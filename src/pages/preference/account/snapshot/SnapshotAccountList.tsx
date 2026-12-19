import React, { useState, useEffect } from 'react';
import { Row, Col, Button, message } from 'antd';
import { PlusOutlined, StarOutlined, ApiOutlined, DownloadOutlined } from '@ant-design/icons';
import { FormattedMessage } from 'react-intl';
import localeService from '@/common/locales';
import {
  SnapshotAccount,
  SnapshotAccountType,
  HAMSTERBASE_ICON_PATH,
  useSnapshotAccounts,
} from '@/common/snapshot';
import SnapshotAccountModal from './SnapshotAccountModal';
import styles from './SnapshotAccountList.less';

interface SnapshotAccountListProps {
  locale: string;
  autoCreateType?: SnapshotAccountType;
  onAutoCreateHandled?: () => void;
}

function renderAccountAvatar(account: SnapshotAccount) {
  if (account.type === 'hamsterbase') {
    return (
      <div className={styles.iconCircle}>
        <img src={HAMSTERBASE_ICON_PATH} alt="HamsterBase" />
      </div>
    );
  }
  if (account.type === 'custom_api') {
    return (
      <div className={styles.iconCircle}>
        <ApiOutlined />
      </div>
    );
  }
  return (
    <div className={styles.iconCircle}>
      <DownloadOutlined />
    </div>
  );
}

function getAccountDescription(account: SnapshotAccount): string {
  if (account.type === 'hamsterbase') {
    const scopeSuffix = account.libraryScope ? ` (${account.libraryScope})` : '';
    return `${account.endpoint || 'http://127.0.0.1:38412/inbox'}${scopeSuffix}`;
  }
  if (account.type === 'custom_api') {
    return account.endpoint || 'HTTP API';
  }
  return localeService.format({
    id: 'snapshot.account.localDownloadDesc',
    defaultMessage: 'Save .mhtml to Downloads',
  });
}

const SnapshotAccountList: React.FC<SnapshotAccountListProps> = ({
  locale,
  autoCreateType,
  onAutoCreateHandled,
}) => {
  const {
    snapshotAccounts,
    defaultSnapshotAccountId,
    addSnapshotAccount,
    updateSnapshotAccount,
    deleteSnapshotAccount,
    setDefaultSnapshotAccountId,
  } = useSnapshotAccounts();

  const [modalVisible, setModalVisible] = useState(false);
  const [editingAccount, setEditingAccount] = useState<SnapshotAccount | null>(null);
  const [initialType, setInitialType] = useState<SnapshotAccountType>('hamsterbase');

  useEffect(() => {
    if (autoCreateType) {
      setEditingAccount(null);
      setInitialType(autoCreateType);
      setModalVisible(true);
      onAutoCreateHandled?.();
    }
  }, [autoCreateType, onAutoCreateHandled]);

  const handleOpenCreate = () => {
    setEditingAccount(null);
    setInitialType('hamsterbase');
    setModalVisible(true);
  };

  const handleOpenEdit = (account: SnapshotAccount) => {
    setEditingAccount(account);
    setInitialType(account.type);
    setModalVisible(true);
  };

  const handleSave = async (account: SnapshotAccount) => {
    if (editingAccount) {
      await updateSnapshotAccount(account);
    } else {
      await addSnapshotAccount(account);
    }
    setModalVisible(false);
    setEditingAccount(null);
    message.success(
      localeService.format({
        id: 'snapshot.account.savedSuccess',
        defaultMessage: 'Snapshot account saved',
      })
    );
  };

  return (
    <>
      <SnapshotAccountModal
        visible={modalVisible}
        locale={locale}
        editingAccount={editingAccount}
        initialType={initialType}
        onCancel={() => {
          setModalVisible(false);
          setEditingAccount(null);
        }}
        onSave={handleSave}
      />
      <Row gutter={10}>
        {snapshotAccounts.map((account) => {
          const isDefault = defaultSnapshotAccountId === account.id;
          return (
            <Col span={8} key={account.id} style={{ marginBottom: 10 }}>
              <div className={styles.card}>
                <div className={styles.star}>
                  <StarOutlined
                    style={isDefault ? { color: 'red' } : undefined}
                    onClick={() => setDefaultSnapshotAccountId(account.id)}
                  />
                </div>
                <div className={styles.userInfo}>
                  {renderAccountAvatar(account)}
                  <div className={styles.name} title={account.name}>
                    {account.name}
                  </div>
                  <div className={styles.description} title={getAccountDescription(account)}>
                    {getAccountDescription(account)}
                  </div>
                </div>
                <div className={styles.operation}>
                  <Button
                    className={styles.editButton}
                    type="primary"
                    onClick={() => handleOpenEdit(account)}
                  >
                    <FormattedMessage id="component.accountItem.edit" defaultMessage="Edit" />
                  </Button>
                  <Button
                    type="primary"
                    danger
                    onClick={() => deleteSnapshotAccount(account.id)}
                  >
                    <FormattedMessage id="component.accountItem.delete" defaultMessage="Delete" />
                  </Button>
                </div>
              </div>
            </Col>
          );
        })}
        <Col span={8}>
          <div className={styles.createButton}>
            <Button
              type="dashed"
              onClick={handleOpenCreate}
              block
              style={{ height: '100%' }}
            >
              <PlusOutlined />
              <FormattedMessage
                id="snapshot.account.addButton"
                defaultMessage="Add Snapshot Account"
              />
            </Button>
          </div>
        </Col>
      </Row>
    </>
  );
};

export default SnapshotAccountList;
