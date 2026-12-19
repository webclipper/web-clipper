import React, { useState, useEffect } from 'react';
import { Button, Input, Select, Alert, Divider } from 'antd';
import {
  ApiOutlined,
  DownloadOutlined,
  ExportOutlined,
  FileImageOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import { useSelector } from 'dva';
import { FormattedMessage } from 'react-intl';
import Container from 'typedi';
import { GlobalStore } from '@/common/types';
import Section from '@/components/section';
import localeService from '@/common/locales';
import { ITabService } from '@/service/common/tab';
import { IContentScriptService } from '@/service/common/contentScript';
import {
  SnapshotAccount,
  HAMSTERBASE_ICON_PATH,
  buildMhtmlFilename,
  captureTabAsMhtml,
  downloadBlobAsFile,
  getHamsterBaseWebsiteUrl,
  requestSnapshotPermissions,
  uploadSnapshotToEndpoint,
} from '@/common/snapshot';
import { trackEvent } from '@/common/analytics';
import styles from './SnapshotPanel.less';

interface SnapshotPanelProps {
  snapshotAccounts: SnapshotAccount[];
  defaultSnapshotAccountId?: string;
  onNavigate: (path: string) => void;
}

type FeedbackState =
  | null
  | {
      type: 'success';
      text: string;
    }
  | {
      type: 'error';
      text: string;
      fallbackBlob?: {
        blob: Blob;
        filename: string;
      };
    };

function renderAccountIcon(type: SnapshotAccount['type']) {
  if (type === 'hamsterbase') {
    return <img src={HAMSTERBASE_ICON_PATH} alt="HamsterBase" />;
  }
  if (type === 'custom_api') {
    return <ApiOutlined style={{ color: '#1890ff' }} />;
  }
  return <DownloadOutlined style={{ color: '#1890ff' }} />;
}

const SnapshotPanel: React.FC<SnapshotPanelProps> = ({
  snapshotAccounts,
  defaultSnapshotAccountId,
  onNavigate,
}) => {
  const { pageTitle, pageUrl, locale } = useSelector((g: GlobalStore) => ({
    pageTitle: g.clipper.clipperHeaderForm.title,
    pageUrl: g.clipper.url,
    locale: g.userPreference.locale,
  }));

  const [title, setTitle] = useState<string>(pageTitle || '');
  const [selectedAccountId, setSelectedAccountId] = useState<string | undefined>(
    defaultSnapshotAccountId || snapshotAccounts[0]?.id
  );
  const [saving, setSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  useEffect(() => {
    if (pageTitle && !title) {
      setTitle(pageTitle);
    }
  }, [pageTitle, title]);

  useEffect(() => {
    if (snapshotAccounts.length === 0) {
      setSelectedAccountId(undefined);
      return;
    }
    if (selectedAccountId && snapshotAccounts.some((o) => o.id === selectedAccountId)) {
      return;
    }
    const preferred =
      (defaultSnapshotAccountId &&
        snapshotAccounts.find((o) => o.id === defaultSnapshotAccountId)?.id) ||
      snapshotAccounts[0].id;
    setSelectedAccountId(preferred);
  }, [snapshotAccounts, defaultSnapshotAccountId, selectedAccountId]);

  const selectedAccount = snapshotAccounts.find((o) => o.id === selectedAccountId);

  const handleCloseClipper = () => {
    Container.get(IContentScriptService).remove();
  };

  const handleFallbackDownload = (blob: Blob, filename: string) => {
    downloadBlobAsFile(blob, filename);
    if (selectedAccount) {
      void trackEvent('snapshot_fallback_download', {
        snapshot_type: selectedAccount.type,
      });
    }
    setFeedback({
      type: 'success',
      text: localeService.format({
        id: 'snapshot.status.downloaded',
        defaultMessage: 'MHTML snapshot download started.',
      }),
    });
  };

  const executeCaptureAndSave = async (account: SnapshotAccount) => {
    setFeedback(null);

    // 必须在点击手势的同步回调中第一时间申请权限
    const granted = await requestSnapshotPermissions(account.type, account.endpoint);
    if (!granted) {
      setFeedback({
        type: 'error',
        text: localeService.format({
          id: 'snapshot.error.permissionDenied',
          defaultMessage:
            'Permission is required to capture full-page MHTML snapshots and connect to the endpoint.',
        }),
      });
      return;
    }

    setSaving(true);
    try {
      const tab = await Container.get(ITabService).getCurrent();
      if (!tab || typeof tab.id !== 'number') {
        throw new Error(
          localeService.format({
            id: 'snapshot.error.noActiveTab',
            defaultMessage: 'Unable to identify the current browser tab.',
          })
        );
      }

      const blob = await captureTabAsMhtml(tab.id);
      const effectiveTitle = title.trim() || tab.title || pageTitle;
      const effectiveUrl = pageUrl || tab.url;
      const filename = buildMhtmlFilename(effectiveTitle, effectiveUrl);

      if (account.type === 'local_download') {
        downloadBlobAsFile(blob, filename);
        void trackEvent('snapshot_save', {
          snapshot_type: account.type,
          result: 'downloaded',
        });
        setFeedback({
          type: 'success',
          text: localeService.format({
            id: 'snapshot.status.downloaded',
            defaultMessage: 'MHTML snapshot download started.',
          }),
        });
        return;
      }

      const uploadResult = await uploadSnapshotToEndpoint({
        account,
        blob,
        filename,
        pageUrl: effectiveUrl,
      });

      if (uploadResult.ok) {
        void trackEvent('snapshot_save', {
          snapshot_type: account.type,
          result: uploadResult.status,
        });
        if (account.type === 'hamsterbase' && uploadResult.status === 'duplicate') {
          setFeedback({
            type: 'success',
            text: localeService.format({
              id: 'snapshot.status.duplicate',
              defaultMessage: 'Already archived in HamsterBase (deduplicated).',
            }),
          });
        } else {
          setFeedback({
            type: 'success',
            text: localeService.format(
              {
                id: 'snapshot.status.uploaded',
                defaultMessage: 'Snapshot saved to {name}.',
              },
              { name: account.name }
            ),
          });
        }
        return;
      }

      if (uploadResult.isNetworkError) {
        void trackEvent('snapshot_save', {
          snapshot_type: account.type,
          result: 'network_error',
        });
        const networkText =
          account.type === 'hamsterbase'
            ? localeService.format({
                id: 'snapshot.error.hamsterbaseNotRunning',
                defaultMessage:
                  'HamsterBase desktop app was not detected. Please open it and enable Local Inbox, or download the .mhtml file locally.',
              })
            : localeService.format({
                id: 'snapshot.error.networkUploadFailed',
                defaultMessage:
                  'Failed to connect to the upload endpoint. You can download the .mhtml file locally instead.',
              });
        setFeedback({
          type: 'error',
          text: networkText,
          fallbackBlob: { blob, filename },
        });
        return;
      }

      let errorText: string;
      switch (uploadResult.code) {
        case 'unauthorized':
          errorText = localeService.format({
            id: 'snapshot.error.unauthorized',
            defaultMessage:
              'Invalid access token. Please check the token in Snapshot Account settings.',
          });
          break;
        case 'library_not_open':
          errorText = localeService.format({
            id: 'snapshot.error.libraryNotOpen',
            defaultMessage:
              'Target library is not currently open in HamsterBase. Please open it and try again.',
          });
          break;
        case 'no_open_library':
          errorText = localeService.format({
            id: 'snapshot.error.noOpenLibrary',
            defaultMessage:
              'No library is currently open in HamsterBase. Please open a library first.',
          });
          break;
        case 'payload_too_large':
          errorText = localeService.format({
            id: 'snapshot.error.payloadTooLarge',
            defaultMessage: 'Snapshot file is too large for the target endpoint.',
          });
          break;
        default:
          errorText =
            uploadResult.message ||
            localeService.format(
              {
                id: 'snapshot.error.httpError',
                defaultMessage: 'Upload failed (HTTP {status}).',
              },
              { status: uploadResult.status || 'Error' }
            );
          break;
      }
      void trackEvent('snapshot_save', {
        snapshot_type: account.type,
        result: 'error',
      });
      setFeedback({
        type: 'error',
        text: errorText,
        fallbackBlob: { blob, filename },
      });
    } catch (error) {
      void trackEvent('snapshot_save', {
        snapshot_type: account.type,
        result: 'error',
      });
      const msg = error instanceof Error ? error.message : String(error);
      if (msg === 'PAGE_CAPTURE_UNSUPPORTED') {
        setFeedback({
          type: 'error',
          text: localeService.format({
            id: 'snapshot.error.unsupportedBrowser',
            defaultMessage:
              'MHTML full-page capture is not supported in this browser (requires Chrome or Edge).',
          }),
        });
      } else {
        setFeedback({
          type: 'error',
          text: msg,
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleQuickLocalDownload = () => {
    executeCaptureAndSave({
      id: 'quick-local-download',
      type: 'local_download',
      name: 'Local Download',
    });
  };

  const renderFeedback = () => {
    if (!feedback) {
      return null;
    }
    if (feedback.type === 'success') {
      return (
        <div className={styles.feedbackBox}>
          <Alert
            type="success"
            showIcon
            message={feedback.text}
            action={
              <Button size="small" type="link" onClick={handleCloseClipper}>
                <FormattedMessage id="page.complete.close" defaultMessage="Close" />
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <div className={styles.feedbackBox}>
        <Alert
          type="error"
          showIcon
          message={feedback.text}
          description={
            feedback.fallbackBlob ? (
              <div className={styles.fallbackAction}>
                <Button
                  size="small"
                  icon={<DownloadOutlined />}
                  onClick={() =>
                    handleFallbackDownload(
                      feedback.fallbackBlob!.blob,
                      feedback.fallbackBlob!.filename
                    )
                  }
                >
                  <FormattedMessage
                    id="snapshot.action.fallbackDownload"
                    defaultMessage="Download .mhtml Locally"
                  />
                </Button>
              </div>
            ) : undefined
          }
        />
      </div>
    );
  };

  // 空状态：尚未配置任何快照账户时，在侧边栏直接展示场景化引导卡并支持 Deep Link 一步直达配置
  if (snapshotAccounts.length === 0) {
    return (
      <div className={styles.panel}>
        <div className={styles.intro}>
          <FormattedMessage
            id="snapshot.empty.intro"
            defaultMessage="Markdown note platforms cannot preserve full offline webpages. Archive complete .mhtml snapshots with all images & original layout:"
          />
        </div>

        <div className={styles.guideCard}>
          <div className={styles.guideHeader}>
            <img className={styles.guideIcon} src={HAMSTERBASE_ICON_PATH} alt="HamsterBase" />
            <span className={styles.guideTitle}>
              <FormattedMessage
                id="snapshot.empty.hamsterbaseTitle"
                defaultMessage="Save to HamsterBase Local Archive"
              />
            </span>
            <span className={styles.recommendBadge}>
              <FormattedMessage id="snapshot.common.recommended" defaultMessage="Recommended" />
            </span>
          </div>
          <div className={styles.guideDesc}>
            <FormattedMessage
              id="snapshot.empty.hamsterbaseDesc"
              defaultMessage="Permanent offline archiving without broken images, with full-text search, highlights, and S3/WebDAV sync to mobile & E-ink (free up to 200 pages)."
            />
          </div>
          <div className={styles.guideActions}>
            <Button
              type="primary"
              block
              onClick={() => {
                void trackEvent('snapshot_cta_click', { target: 'bind_hamsterbase' });
                onNavigate('/preference/account?tab=snapshot&create=hamsterbase');
              }}
            >
              <FormattedMessage
                id="snapshot.empty.bindHamsterbase"
                defaultMessage="Bind HamsterBase Local Archive"
              />
            </Button>
            <div className={styles.downloadLink}>
              <a
                href={getHamsterBaseWebsiteUrl(locale, 'ext_service_card')}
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
            </div>
          </div>
        </div>

        <div className={styles.otherOptions}>
          <Button
            type="link"
            size="small"
            loading={saving}
            style={{ padding: 0, fontSize: 12 }}
            onClick={() => {
              void trackEvent('snapshot_cta_click', { target: 'quick_download' });
              handleQuickLocalDownload();
            }}
          >
            <FormattedMessage
              id="snapshot.empty.quickDownload"
              defaultMessage="Download .mhtml File"
            />
          </Button>
          <Divider type="vertical" />
          <Button
            type="link"
            size="small"
            style={{ padding: 0, fontSize: 12 }}
            onClick={() => {
              void trackEvent('snapshot_cta_click', { target: 'custom_api' });
              onNavigate('/preference/account?tab=snapshot&create=custom_api');
            }}
          >
            <FormattedMessage
              id="snapshot.empty.customApi"
              defaultMessage="Custom HTTP API"
            />
          </Button>
        </div>

        {renderFeedback()}
      </div>
    );
  }

  // 日常一键归档态
  return (
    <div className={styles.panel}>
      <Section title={<FormattedMessage id="snapshot.panel.title" defaultMessage="Page Title" />}>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={localeService.format({
            id: 'snapshot.panel.titlePlaceholder',
            defaultMessage: 'Snapshot filename / title',
          })}
        />
      </Section>

      <div className={styles.metaBox}>
        {pageUrl && (
          <div className={styles.urlRow} title={pageUrl}>
            {pageUrl}
          </div>
        )}
        <div className={styles.formatHint}>
          <FileImageOutlined />
          <FormattedMessage
            id="snapshot.panel.formatHint"
            defaultMessage="Includes all images & original layout (.mhtml)"
          />
        </div>
      </div>

      <Section
        title={<FormattedMessage id="snapshot.panel.destination" defaultMessage="Save To" />}
      >
        <div className={styles.accountRow}>
          <Select
            style={{ flex: 1, minWidth: 0 }}
            value={selectedAccountId}
            onChange={(value) => {
              setSelectedAccountId(value);
              setFeedback(null);
            }}
          >
            {snapshotAccounts.map((account) => (
              <Select.Option key={account.id} value={account.id}>
                <span className={styles.accountOption}>
                  {renderAccountIcon(account.type)}
                  <span>{account.name}</span>
                </span>
              </Select.Option>
            ))}
          </Select>
          <Button
            icon={<SettingOutlined />}
            title={localeService.format({
              id: 'snapshot.panel.manageAccounts',
              defaultMessage: 'Manage Snapshot Accounts',
            })}
            onClick={() => onNavigate('/preference/account?tab=snapshot')}
          />
        </div>
      </Section>

      <Button
        type="primary"
        size="large"
        block
        loading={saving}
        disabled={!selectedAccount || saving}
        onClick={() => selectedAccount && executeCaptureAndSave(selectedAccount)}
      >
        <FormattedMessage
          id="snapshot.panel.saveButton"
          defaultMessage="Save Offline Snapshot"
        />
      </Button>

      {renderFeedback()}
    </div>
  );
};

export default SnapshotPanel;
