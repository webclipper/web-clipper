import * as React from 'react';
import {
  asyncAddAccount,
  asyncDeleteAccount,
  asyncUpdateDefaultAccountId,
  asyncUpdateAccount,
} from 'pageActions/account';
import { PlusOutlined } from '@ant-design/icons';
import { Form } from '@ant-design/compatible';
import '@ant-design/compatible/assets/index.less';
import { Button, Row, Col, Tabs } from 'antd';
import { bindActionCreators, Dispatch } from 'redux';
import { connect, router } from 'dva';
import { RouteComponentProps } from 'react-router';
import queryString from 'query-string';
import AccountItem from '../../../components/accountItem';
import styles from './index.less';
import EditAccountModal from './modal/editAccountModal';
import { FormComponentProps } from '@ant-design/compatible/lib/form';
import CreateAccountModal from './modal/createAccountModal';
import { GlobalStore, AccountPreference } from 'common/types';
import { FormattedMessage } from 'react-intl';
import { asyncChangeAccount } from '@/actions/clipper';
import {
  SnapshotAccountType,
  isSnapshotFeatureSupported,
  isValidSnapshotAccountType,
} from '@/common/snapshot';
import SnapshotAccountList from './snapshot/SnapshotAccountList';

const useActions = {
  asyncAddAccount: asyncAddAccount.started,
  asyncDeleteAccount: asyncDeleteAccount.started,
  asyncUpdateAccount: asyncUpdateAccount,
  asyncUpdateDefaultAccountId: asyncUpdateDefaultAccountId.started,
  asyncChangeAccount: asyncChangeAccount.started,
};

const mapStateToProps = ({
  clipper: { currentAccountId },
  account: { accounts, defaultAccountId },
  userPreference: { servicesMeta, imageHostingServicesMeta, imageHosting, locale },
}: GlobalStore) => {
  return {
    currentAccountId,
    imageHostingServicesMeta,
    accounts,
    defaultAccountId,
    servicesMeta,
    imageHosting,
    locale,
  };
};
type PageState = {
  showAccountModal: boolean;
  currentAccount: null | AccountPreference;
  activeTab: 'note' | 'snapshot';
  autoCreateType?: SnapshotAccountType;
};

type PageStateProps = ReturnType<typeof mapStateToProps>;
type PageDispatchProps = typeof useActions;
type PageProps = PageStateProps & PageDispatchProps & FormComponentProps & RouteComponentProps;
const mapDispatchToProps = (dispatch: Dispatch) =>
  bindActionCreators<PageDispatchProps, PageDispatchProps>(useActions, dispatch);

function parseAccountQuery(search: string): {
  tab?: 'note' | 'snapshot';
  create?: SnapshotAccountType;
} {
  const parsed = queryString.parse(search);
  const rawTab = typeof parsed.tab === 'string' ? parsed.tab : undefined;
  const rawCreate = typeof parsed.create === 'string' ? parsed.create : undefined;
  return {
    tab: rawTab === 'snapshot' ? 'snapshot' : rawTab === 'note' ? 'note' : undefined,
    create: isValidSnapshotAccountType(rawCreate) ? rawCreate : undefined,
  };
}

class Page extends React.Component<PageProps, PageState> {
  constructor(props: PageProps) {
    super(props);
    const { tab, create } = parseAccountQuery(props.location.search);
    this.state = {
      showAccountModal: false,
      currentAccount: null,
      activeTab: tab === 'snapshot' || create ? 'snapshot' : 'note',
      autoCreateType: create,
    };
  }

  componentDidUpdate(prevProps: PageProps) {
    if (prevProps.location.search !== this.props.location.search) {
      const { tab, create } = parseAccountQuery(this.props.location.search);
      if (tab === 'snapshot' || create) {
        this.setState({
          activeTab: 'snapshot',
          autoCreateType: create,
        });
      } else if (tab === 'note') {
        this.setState({
          activeTab: 'note',
          autoCreateType: undefined,
        });
      }
    }
  }

  handleTabChange = (key: string) => {
    const nextTab = key === 'snapshot' ? 'snapshot' : 'note';
    this.setState({ activeTab: nextTab, autoCreateType: undefined });
    const nextSearch = nextTab === 'snapshot' ? '?tab=snapshot' : '';
    if (this.props.location.search !== nextSearch) {
      this.props.history.replace({
        pathname: this.props.location.pathname,
        search: nextSearch,
      });
    }
  };

  handleAutoCreateHandled = () => {
    this.setState({ autoCreateType: undefined });
  };

  handleSetDefaultId = (id: string) => {
    if (this.props.defaultAccountId === id) {
      return;
    }
    this.props.asyncUpdateDefaultAccountId({ id });
  };

  handleEdit = (accountId: string) => {
    const currentAccount = this.props.accounts.find(o => o.id === accountId);
    if (!currentAccount) {
      return;
    }
    this.toggleAccountModal(currentAccount);
  };

  handleAdd = (id: string, userInfo: any) => {
    const { form } = this.props;
    form.validateFields((error, values) => {
      if (error) {
        return;
      }
      const { type, defaultRepositoryId, imageHosting, ...info } = values;
      this.props.asyncAddAccount({
        id,
        type,
        defaultRepositoryId,
        imageHosting,
        info,
        userInfo,
        callback: this.handleCancel,
      });
    });
  };

  handleCancel = () => {
    const { form } = this.props;
    form.resetFields();
    this.toggleAccountModal();
  };

  toggleAccountModal = (currentAccount?: AccountPreference) => {
    const { showAccountModal } = this.state;
    this.setState(
      {
        showAccountModal: !showAccountModal,
      },
      () => {
        this.setState({
          currentAccount: currentAccount || null,
        });
      }
    );
  };

  handleEditAccount = (id: string, userInfo: any, newId: string) => {
    const { form, asyncUpdateAccount } = this.props;
    form.validateFields((error, values) => {
      if (error) {
        return;
      }
      const { type, defaultRepositoryId, imageHosting, ...info } = values;
      asyncUpdateAccount({
        account: { type, defaultRepositoryId, imageHosting, info },
        id,
        newId,
        userInfo,
        callback: () => {
          this.handleCancel();
        },
      });
    });
  };

  getAccountModal = () => {
    const { showAccountModal, currentAccount } = this.state;
    const { servicesMeta, form, imageHostingServicesMeta, imageHosting } = this.props;
    const { handleAdd, handleCancel } = this;
    if (!showAccountModal) {
      return;
    }
    if (currentAccount) {
      return (
        <EditAccountModal
          visible
          form={form}
          imageHosting={imageHosting}
          imageHostingServicesMeta={imageHostingServicesMeta}
          servicesMeta={servicesMeta}
          currentAccount={currentAccount}
          onCancel={this.handleCancel}
          onEdit={this.handleEditAccount}
        />
      );
    }
    return (
      <CreateAccountModal
        visible
        form={form}
        imageHosting={imageHosting}
        imageHostingServicesMeta={imageHostingServicesMeta}
        servicesMeta={servicesMeta}
        onAdd={handleAdd}
        onCancel={handleCancel}
      />
    );
  };

  render() {
    const { defaultAccountId, accounts, asyncDeleteAccount, servicesMeta, locale } = this.props;
    const { activeTab, autoCreateType } = this.state;
    const { handleEdit, handleSetDefaultId, toggleAccountModal } = this;
    const snapshotSupported = isSnapshotFeatureSupported();

    const noteAccountsGrid = (
      <Row gutter={10}>
        {accounts.map(account => (
          <Col span={8} key={account.id} style={{ marginBottom: 10 }}>
            <AccountItem
              isDefault={defaultAccountId === account.id}
              id={account.id}
              name={account.name}
              description={account.description}
              avatar={account.avatar || servicesMeta[account.type].icon}
              onDelete={id => asyncDeleteAccount({ id })}
              onEdit={id => handleEdit(id)}
              onSetDefaultAccount={id => handleSetDefaultId(id)}
            />
          </Col>
        ))}
        <Col span={8}>
          <div className={styles.createButton}>
            <Button
              type="dashed"
              onClick={() => toggleAccountModal()}
              block
              style={{ height: '100%' }}
            >
              <PlusOutlined />
              <FormattedMessage id="preference.account.add" defaultMessage="Bind Account" />
            </Button>
          </div>
        </Col>
      </Row>
    );

    return (
      <React.Fragment>
        {this.getAccountModal()}
        {snapshotSupported ? (
          <Tabs activeKey={activeTab} onChange={this.handleTabChange}>
            <Tabs.TabPane
              key="note"
              tab={
                <FormattedMessage
                  id="preference.account.tab.note"
                  defaultMessage="Note Accounts (Markdown)"
                />
              }
            >
              {noteAccountsGrid}
            </Tabs.TabPane>
            <Tabs.TabPane
              key="snapshot"
              tab={
                <FormattedMessage
                  id="preference.account.tab.snapshot"
                  defaultMessage="Snapshot Accounts (Offline Full-Page)"
                />
              }
            >
              <SnapshotAccountList
                locale={locale}
                autoCreateType={autoCreateType}
                onAutoCreateHandled={this.handleAutoCreateHandled}
              />
            </Tabs.TabPane>
          </Tabs>
        ) : (
          noteAccountsGrid
        )}
      </React.Fragment>
    );
  }
}

export default router.withRouter(
  connect(mapStateToProps, mapDispatchToProps)(Form.create<PageProps>()(Page))
);
