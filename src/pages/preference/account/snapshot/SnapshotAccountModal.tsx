import React, { useState, useEffect } from 'react';
import { Modal, Input, Button, Alert, Typography } from 'antd';
import {
  ApiOutlined,
  DownloadOutlined,
  DownOutlined,
  RightOutlined,
  ExportOutlined,
} from '@ant-design/icons';
import { FormattedMessage } from 'react-intl';
import shortUuid from 'short-uuid';
import classNames from 'classnames';
import localeService from '@/common/locales';
import {
  SnapshotAccount,
  SnapshotAccountType,
  DEFAULT_HAMSTERBASE_ENDPOINT,
  DEFAULT_CUSTOM_API_FILE_FIELD,
  HAMSTERBASE_ICON_PATH,
  getHamsterBaseWebsiteUrl,
  getHamsterBaseInboxDocsUrl,
  normalizeSnapshotEndpoint,
  requestSnapshotPermissions,
  testHamsterBaseConnection,
} from '@/common/snapshot';
import { trackEvent } from '@/common/analytics';
import styles from './SnapshotAccountModal.less';

interface SnapshotAccountModalProps {
  visible: boolean;
  locale: string;
  editingAccount: SnapshotAccount | null;
  initialType?: SnapshotAccountType;
  onCancel: () => void;
  onSave: (account: SnapshotAccount) => Promise<void>;
}

function getDefaultNameForType(type: SnapshotAccountType): string {
  switch (type) {
    case 'hamsterbase':
      return 'HamsterBase';
    case 'custom_api':
      return localeService.format({
        id: 'snapshot.account.type.customApi',
        defaultMessage: 'Custom HTTP API',
      });
    case 'local_download':
      return localeService.format({
        id: 'snapshot.account.type.localDownload',
        defaultMessage: 'Local Download (.mhtml)',
      });
  }
}

const SnapshotAccountModal: React.FC<SnapshotAccountModalProps> = ({
  visible,
  locale,
  editingAccount,
  initialType = 'hamsterbase',
  onCancel,
  onSave,
}) => {
  const isEditing = Boolean(editingAccount);
  const [type, setType] = useState<SnapshotAccountType>(editingAccount?.type || initialType);
  const [name, setName] = useState<string>(
    editingAccount?.name || getDefaultNameForType(initialType)
  );
  const [nameTouched, setNameTouched] = useState<boolean>(Boolean(editingAccount));
  const [endpoint, setEndpoint] = useState<string>(
    editingAccount?.endpoint || (initialType === 'hamsterbase' ? DEFAULT_HAMSTERBASE_ENDPOINT : '')
  );
  const [token, setToken] = useState<string>(editingAccount?.token || '');
  const [libraryScope, setLibraryScope] = useState<string>(editingAccount?.libraryScope || '');
  const [fileFieldName, setFileFieldName] = useState<string>(
    editingAccount?.fileFieldName || DEFAULT_CUSTOM_API_FILE_FIELD
  );
  const [showAdvanced, setShowAdvanced] = useState<boolean>(Boolean(editingAccount?.libraryScope));
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [canSaveAnyway, setCanSaveAnyway] = useState<boolean>(false);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const nextType = editingAccount?.type || initialType;
    setType(nextType);
    setName(editingAccount?.name || getDefaultNameForType(nextType));
    setNameTouched(Boolean(editingAccount));
    setEndpoint(
      editingAccount?.endpoint || (nextType === 'hamsterbase' ? DEFAULT_HAMSTERBASE_ENDPOINT : '')
    );
    setToken(editingAccount?.token || '');
    setLibraryScope(editingAccount?.libraryScope || '');
    setFileFieldName(editingAccount?.fileFieldName || DEFAULT_CUSTOM_API_FILE_FIELD);
    setShowAdvanced(Boolean(editingAccount?.libraryScope));
    setErrorMsg(null);
    setCanSaveAnyway(false);
    setSubmitting(false);
  }, [visible, editingAccount, initialType]);

  const handleTypeChange = (nextType: SnapshotAccountType) => {
    if (isEditing || nextType === type) {
      return;
    }
    setType(nextType);
    if (!nameTouched) {
      setName(getDefaultNameForType(nextType));
    }
    if (nextType === 'hamsterbase' && !endpoint.trim()) {
      setEndpoint(DEFAULT_HAMSTERBASE_ENDPOINT);
    } else if (nextType === 'custom_api' && endpoint === DEFAULT_HAMSTERBASE_ENDPOINT) {
      setEndpoint('');
    }
    setErrorMsg(null);
    setCanSaveAnyway(false);
  };

  const buildAccountPayload = (): SnapshotAccount | null => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg(
        localeService.format({
          id: 'snapshot.account.form.nameRequired',
          defaultMessage: 'Please enter an account name.',
        })
      );
      return null;
    }

    if (type === 'local_download') {
      return {
        id: editingAccount?.id || `snapshot-${shortUuid.generate()}`,
        type: 'local_download',
        name: trimmedName,
      };
    }

    let normalizedEndpoint: string;
    try {
      normalizedEndpoint = normalizeSnapshotEndpoint(
        endpoint,
        type === 'hamsterbase' ? DEFAULT_HAMSTERBASE_ENDPOINT : undefined
      );
    } catch {
      setErrorMsg(
        localeService.format({
          id: 'snapshot.account.form.endpointInvalid',
          defaultMessage: 'Please enter a valid HTTP or HTTPS endpoint URL.',
        })
      );
      return null;
    }

    if (type === 'hamsterbase') {
      const trimmedToken = token.trim();
      if (!trimmedToken) {
        setErrorMsg(
          localeService.format({
            id: 'snapshot.account.form.tokenRequired',
            defaultMessage: 'Please enter the local inbox access token.',
          })
        );
        return null;
      }
      return {
        id: editingAccount?.id || `snapshot-${shortUuid.generate()}`,
        type: 'hamsterbase',
        name: trimmedName,
        endpoint: normalizedEndpoint,
        token: trimmedToken,
        libraryScope: libraryScope.trim() || undefined,
      };
    }

    return {
      id: editingAccount?.id || `snapshot-${shortUuid.generate()}`,
      type: 'custom_api',
      name: trimmedName,
      endpoint: normalizedEndpoint,
      token: token.trim() || undefined,
      fileFieldName: fileFieldName.trim() || DEFAULT_CUSTOM_API_FILE_FIELD,
    };
  };

  const handleSubmit = async (skipConnectionTest = false) => {
    setErrorMsg(null);
    setCanSaveAnyway(false);

    // 必须在点击手势的同步回调中第一时间发起可选权限申请，避免异步后丢失 User Gesture
    const permissionEndpoint =
      type === 'hamsterbase'
        ? endpoint.trim() || DEFAULT_HAMSTERBASE_ENDPOINT
        : type === 'custom_api'
        ? endpoint.trim()
        : undefined;
    const granted = await requestSnapshotPermissions(type, permissionEndpoint);
    if (!granted) {
      setErrorMsg(
        localeService.format({
          id: 'snapshot.error.permissionDenied',
          defaultMessage:
            'Permission is required to capture full-page MHTML snapshots and connect to the endpoint.',
        })
      );
      return;
    }

    const payload = buildAccountPayload();
    if (!payload) {
      return;
    }

    setSubmitting(true);
    try {
      if (type === 'hamsterbase' && !skipConnectionTest) {
        const result = await testHamsterBaseConnection(
          payload.endpoint!,
          payload.token!,
          payload.libraryScope
        );
        if (!result.ok) {
          switch (result.code) {
            case 'unauthorized':
              setErrorMsg(
                localeService.format({
                  id: 'snapshot.error.unauthorized',
                  defaultMessage:
                    'Invalid access token. Please copy the token from HamsterBase Local Inbox settings.',
                })
              );
              break;
            case 'library_not_open':
              setErrorMsg(
                localeService.format({
                  id: 'snapshot.error.libraryNotOpen',
                  defaultMessage:
                    'Target library is not currently open in HamsterBase. Check the library scope or open the library first.',
                })
              );
              setCanSaveAnyway(true);
              break;
            case 'no_open_library':
              setErrorMsg(
                localeService.format({
                  id: 'snapshot.error.noOpenLibrary',
                  defaultMessage:
                    'No library is currently open in HamsterBase. Please open a library and try again.',
                })
              );
              setCanSaveAnyway(true);
              break;
            case 'network_error':
              setErrorMsg(
                localeService.format({
                  id: 'snapshot.error.cannotConnect',
                  defaultMessage:
                    'Could not connect to the local inbox. Please ensure HamsterBase desktop app is running and Local Inbox is enabled.',
                })
              );
              setCanSaveAnyway(true);
              break;
            default:
              setErrorMsg(
                localeService.format(
                  {
                    id: 'snapshot.error.httpError',
                    defaultMessage: 'Connection failed (HTTP {status}).',
                  },
                  { status: result.status || 'Error' }
                )
              );
              setCanSaveAnyway(true);
              break;
          }
          return;
        }
      }

      await onSave(payload);
      void trackEvent('snapshot_account_save', {
        snapshot_type: payload.type,
        mode: isEditing ? 'edit' : 'create',
        verified: type === 'hamsterbase' ? !skipConnectionTest : true,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const primaryButtonText =
    type === 'hamsterbase' ? (
      <FormattedMessage id="snapshot.account.testAndSave" defaultMessage="Test & Save" />
    ) : (
      <FormattedMessage id="snapshot.account.authorizeAndSave" defaultMessage="Authorize & Save" />
    );

  return (
    <Modal
      visible={visible}
      destroyOnClose
      onCancel={onCancel}
      title={
        isEditing ? (
          <FormattedMessage
            id="snapshot.account.editTitle"
            defaultMessage="Edit Snapshot Account"
          />
        ) : (
          <FormattedMessage id="snapshot.account.addTitle" defaultMessage="Add Snapshot Account" />
        )
      }
      footer={
        <div className={styles.footerBar}>
          <Button onClick={onCancel} disabled={submitting}>
            <FormattedMessage id="snapshot.common.cancel" defaultMessage="Cancel" />
          </Button>
          {canSaveAnyway && type === 'hamsterbase' && (
            <Button onClick={() => handleSubmit(true)} loading={submitting}>
              <FormattedMessage id="snapshot.account.saveAnyway" defaultMessage="Save Anyway" />
            </Button>
          )}
          <Button type="primary" onClick={() => handleSubmit(false)} loading={submitting}>
            {primaryButtonText}
          </Button>
        </div>
      }
    >
      {!isEditing && (
        <div className={styles.typeGrid}>
          <div
            className={classNames(styles.typeCard, {
              [styles.typeCardActive]: type === 'hamsterbase',
            })}
            onClick={() => handleTypeChange('hamsterbase')}
          >
            <span className={styles.recommendTag}>
              <FormattedMessage id="snapshot.common.recommended" defaultMessage="Recommended" />
            </span>
            <div className={styles.typeIcon}>
              <img src={HAMSTERBASE_ICON_PATH} alt="HamsterBase" />
            </div>
            <div className={styles.typeTitle}>HamsterBase</div>
          </div>

          <div
            className={classNames(styles.typeCard, {
              [styles.typeCardActive]: type === 'custom_api',
            })}
            onClick={() => handleTypeChange('custom_api')}
          >
            <div className={styles.typeIcon}>
              <ApiOutlined />
            </div>
            <div className={styles.typeTitle}>
              <FormattedMessage
                id="snapshot.account.type.customApi"
                defaultMessage="Custom HTTP API"
              />
            </div>
          </div>

          <div
            className={classNames(styles.typeCard, {
              [styles.typeCardActive]: type === 'local_download',
            })}
            onClick={() => handleTypeChange('local_download')}
          >
            <div className={styles.typeIcon}>
              <DownloadOutlined />
            </div>
            <div className={styles.typeTitle}>
              <FormattedMessage
                id="snapshot.account.type.localDownloadShort"
                defaultMessage="Local .mhtml"
              />
            </div>
          </div>
        </div>
      )}

      {type === 'hamsterbase' && (
        <div className={styles.infoBox}>
          <div>
            <FormattedMessage
              id="snapshot.hamsterbase.setupIntro"
              defaultMessage="Connect to the local HamsterBase desktop inbox to archive complete .mhtml webpages (with all images & original layout), offline full-text search, highlights, and S3/WebDAV sync to mobile & E-ink devices (free up to 200 pages)."
            />
          </div>
          <div className={styles.infoLinks}>
            <a
              href={getHamsterBaseWebsiteUrl(locale, 'ext_setup')}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                void trackEvent('snapshot_cta_click', { target: 'download_client' });
              }}
            >
              <FormattedMessage
                id="snapshot.hamsterbase.downloadClient"
                defaultMessage="Download Desktop App"
              />{' '}
              <ExportOutlined />
            </a>
            <a
              href={getHamsterBaseInboxDocsUrl(locale)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                void trackEvent('snapshot_cta_click', { target: 'setup_docs' });
              }}
            >
              <FormattedMessage
                id="snapshot.hamsterbase.setupDocs"
                defaultMessage="Setup Guide"
              />{' '}
              <ExportOutlined />
            </a>
          </div>
        </div>
      )}

      {type === 'local_download' && (
        <div className={styles.infoBox}>
          <FormattedMessage
            id="snapshot.localDownload.setupIntro"
            defaultMessage="Captures the current page as a single self-contained .mhtml file (including images and styles) and saves it to your browser's default Downloads folder."
          />
        </div>
      )}

      {type === 'custom_api' && (
        <div className={styles.infoBox}>
          <FormattedMessage
            id="snapshot.customApi.setupIntro"
            defaultMessage="Uploads the captured .mhtml snapshot via HTTP POST multipart/form-data (compatible with SingleFile REST Form API)."
          />
        </div>
      )}

      <div style={{ marginBottom: 12 }}>
        <Typography.Text strong style={{ display: 'block', marginBottom: 4 }}>
          <FormattedMessage id="snapshot.account.form.name" defaultMessage="Account Name" />
        </Typography.Text>
        <Input
          value={name}
          onChange={(e) => {
            setNameTouched(true);
            setName(e.target.value);
          }}
          placeholder={getDefaultNameForType(type)}
        />
      </div>

      {(type === 'hamsterbase' || type === 'custom_api') && (
        <div style={{ marginBottom: 12 }}>
          <Typography.Text strong style={{ display: 'block', marginBottom: 4 }}>
            <FormattedMessage id="snapshot.account.form.endpoint" defaultMessage="Endpoint URL" />
          </Typography.Text>
          <Input
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder={
              type === 'hamsterbase'
                ? DEFAULT_HAMSTERBASE_ENDPOINT
                : 'https://your-server.example.com/inbox'
            }
          />
        </div>
      )}

      {type === 'hamsterbase' && (
        <div style={{ marginBottom: 12 }}>
          <Typography.Text strong style={{ display: 'block', marginBottom: 4 }}>
            <FormattedMessage id="snapshot.account.form.token" defaultMessage="Access Token" />
          </Typography.Text>
          <Input.Password
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={localeService.format({
              id: 'snapshot.account.form.tokenPlaceholder',
              defaultMessage: 'Paste token from HamsterBase Local Inbox settings',
            })}
          />
        </div>
      )}

      {type === 'hamsterbase' && (
        <div>
          <Button
            type="link"
            size="small"
            className={styles.advancedToggle}
            onClick={() => setShowAdvanced((prev) => !prev)}
            icon={showAdvanced ? <DownOutlined /> : <RightOutlined />}
          >
            <FormattedMessage
              id="snapshot.account.form.advanced"
              defaultMessage="Advanced Options"
            />
          </Button>
          {showAdvanced && (
            <div style={{ marginBottom: 12 }}>
              <Typography.Text style={{ display: 'block', marginBottom: 4 }}>
                <FormattedMessage
                  id="snapshot.account.form.libraryScope"
                  defaultMessage="Library Scope (Optional)"
                />
              </Typography.Text>
              <Input
                value={libraryScope}
                onChange={(e) => setLibraryScope(e.target.value)}
                placeholder={localeService.format({
                  id: 'snapshot.account.form.libraryScopePlaceholder',
                  defaultMessage: 'Leave blank to use active library, or enter library scope',
                })}
              />
            </div>
          )}
        </div>
      )}

      {type === 'custom_api' && (
        <>
          <div style={{ marginBottom: 12 }}>
            <Typography.Text strong style={{ display: 'block', marginBottom: 4 }}>
              <FormattedMessage
                id="snapshot.account.form.authorization"
                defaultMessage="Authorization / Token (Optional)"
              />
            </Typography.Text>
            <Input.Password
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Bearer ..."
            />
          </div>
          <div style={{ marginBottom: 12 }}>
            <Typography.Text strong style={{ display: 'block', marginBottom: 4 }}>
              <FormattedMessage
                id="snapshot.account.form.fileFieldName"
                defaultMessage="File Field Name"
              />
            </Typography.Text>
            <Input
              value={fileFieldName}
              onChange={(e) => setFileFieldName(e.target.value)}
              placeholder={DEFAULT_CUSTOM_API_FILE_FIELD}
            />
          </div>
        </>
      )}

      {errorMsg && (
        <Alert
          type="error"
          showIcon
          className={styles.errorAlert}
          message={errorMsg}
        />
      )}
    </Modal>
  );
};

export default SnapshotAccountModal;
