import React, { useEffect, useMemo, useCallback, useState } from 'react';
import styles from './index.less';
import ClipExtension from './ClipExtension';
import ToolExtensions from './toolExtensions';
import SnapshotPanel from './SnapshotPanel';
import { CaretDownOutlined, SettingOutlined, FileTextOutlined, InboxOutlined } from '@ant-design/icons';
import { Button, Badge, Dropdown, Menu } from 'antd';
import classNames from 'classnames';
import { connect, routerRedux } from 'dva';
import { GlobalStore } from '@/common/types';
import { isEqual } from 'lodash';
import { ToolContainer } from 'components/container';
import { selectRepository, asyncChangeAccount } from 'pageActions/clipper';
import { asyncRunExtension } from 'pageActions/userPreference';
import Section from 'components/section';
import { DvaRouterProps } from 'common/types';
import useFilterExtensions from '@/common/hooks/useFilterExtensions';
import { FormattedMessage } from 'react-intl';
import matchUrl from '@/common/matchUrl';
import Header from './Header';
import RepositorySelect from '@/components/RepositorySelect';
import Container from 'typedi';
import { IConfigService } from '@/service/common/config';
import { Observer, useObserver } from 'mobx-react';
import IconAvatar from '@/components/avatar';
import UserItem from '@/components/userItem';
import { IContentScriptService } from '@/service/common/contentScript';
import { IExtensionService, IExtensionContainer } from '@/service/common/extension';
import { IExtensionWithId, InitContext } from '@/extensions/common';
import { localStorageService, syncStorageService } from '@/common/chrome/storage';
import {
  SNAPSHOT_TAB_SEEN_KEY,
  isSnapshotFeatureSupported,
  useSnapshotAccounts,
} from '@/common/snapshot';
import { trackEvent } from '@/common/analytics';

function hasStoredNoteAccounts(): boolean {
  const raw = syncStorageService.get('accounts', '[]');
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

const mapStateToProps = ({
  clipper: {
    currentAccountId,
    url,
    currentRepository,
    repositories,
    currentImageHostingService,
    clipperData,
  },
  loading,
  account: { accounts },
  userPreference: { locale, servicesMeta },
}: GlobalStore) => {
  const currentAccount = accounts.find(o => o.id === currentAccountId);
  const loadingAccount = loading.effects[asyncChangeAccount.started.type];
  return {
    hasEditor: typeof clipperData['/editor'] !== 'undefined',
    loadingAccount,
    accounts,
    currentImageHostingService,
    url,
    currentAccountId,
    currentRepository,
    currentAccount,
    repositories,
    locale,
    servicesMeta,
  };
};
type PageStateProps = ReturnType<typeof mapStateToProps>;
type PageProps = PageStateProps & DvaRouterProps;

const Page = React.memo<PageProps>(
  props => {
    const extensionService = Container.get(IExtensionService);
    const {
      repositories,
      currentAccount,
      currentRepository,
      loadingAccount,
      url,
      currentImageHostingService,
      history: {
        location: { pathname, search },
      },
      dispatch,
      accounts,
      servicesMeta,
      hasEditor,
    } = props;

    const snapshotSupported = isSnapshotFeatureSupported();
    const { snapshotAccounts, defaultSnapshotAccountId } = useSnapshotAccounts();
    const [snapshotTabSeen, setSnapshotTabSeen] = useState<boolean>(
      () => localStorageService.get(SNAPSHOT_TAB_SEEN_KEY) === '1'
    );

    const isSnapshotMode =
      snapshotSupported &&
      (pathname === '/snapshot' ||
        (pathname.startsWith('/preference/account') && search.includes('tab=snapshot')));

    useEffect(() => {
      void trackEvent('clipper_open', {
        tab: isSnapshotMode ? 'snapshot' : 'note',
      });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
      if (isSnapshotMode && !snapshotTabSeen) {
        setSnapshotTabSeen(true);
        localStorageService.set(SNAPSHOT_TAB_SEEN_KEY, '1');
      }
    }, [isSnapshotMode, snapshotTabSeen]);

    const extensions = useObserver(() => {
      return Container.get(IExtensionContainer)
        .extensions.filter(o => !extensionService.DisabledExtensionIds.includes(o.id))
        .filter(o => {
          return !o.manifest.powerpack;
        })
        .filter(o => {
          const matches = o.manifest.matches;
          if (Array.isArray(matches)) {
            // eslint-disable-next-line max-nested-callbacks
            return matches.some(o => matchUrl(o, url!));
          }
          return true;
        });
    });

    const configService = Container.get(IConfigService);

    const currentService = currentAccount ? servicesMeta[currentAccount.type] : null;

    useEffect(() => {
      if (!snapshotSupported && pathname === '/snapshot') {
        dispatch(routerRedux.push('/'));
        return;
      }
      if (pathname === '/') {
        if (accounts.length === 0 && !hasStoredNoteAccounts()) {
          if (snapshotSupported && snapshotAccounts.length > 0) {
            dispatch(routerRedux.push('/snapshot'));
            return;
          }
          dispatch(routerRedux.push('/preference/account'));
          return;
        }
      }
    }, [accounts.length, snapshotSupported, snapshotAccounts.length, dispatch, pathname]);

    const onRepositorySelect = useCallback(
      (repositoryId: string) => {
        dispatch(selectRepository({ repositoryId }));
      },
      [dispatch]
    );
    let repositoryId: string | undefined;
    if (currentRepository) {
      repositoryId = currentRepository.id;
    }
    useEffect(() => {
      if (currentAccount && currentAccount.defaultRepositoryId) {
        if (repositoryId) {
          return;
        }
        onRepositorySelect(currentAccount.defaultRepositoryId);
      }
    }, [repositoryId, currentAccount, onRepositorySelect]);

    const push = (path: string) => dispatch(routerRedux.push(path));

    const enableExtensions: IExtensionWithId[] = extensions.filter(o => {
      if (o.extensionLifeCycle.init) {
        const context: InitContext = {
          locale: props.locale,
          accountInfo: {
            type: currentAccount && currentAccount.type,
          },
          url,
          pathname,
          currentImageHostingService,
        };
        return o.extensionLifeCycle.init(context);
      }
      return true;
    });

    const [toolExtensions, clipExtensions] = useFilterExtensions(enableExtensions);

    const header = useMemo(() => {
      return (
        <Header
          pathname={pathname}
          service={currentService}
          currentRepository={currentRepository}
        />
      );
    }, [pathname, currentService, currentRepository]);

    const overlay = useMemo(() => {
      return (
        <Menu onClick={e => dispatch(asyncChangeAccount.started({ id: e.key as string }))}>
          {props.accounts.map(o => (
            <Menu.Item key={o.id} title={o.name}>
              <UserItem
                avatar={o.avatar}
                name={o.name}
                description={o.description}
                icon={servicesMeta[o.type].icon}
              />
            </Menu.Item>
          ))}
        </Menu>
      );
    }, [dispatch, props.accounts, servicesMeta]);

    const dropdown = (
      <Dropdown overlay={overlay} placement="bottomRight">
        <div style={{ display: 'flex', alignItems: 'center' }}>
          {!!currentAccount && (
            <IconAvatar
              size="small"
              avatar={currentAccount.avatar}
              icon={servicesMeta[currentAccount.type].icon}
            />
          )}
          <CaretDownOutlined
            style={{ fontSize: 8, color: 'rgb(140, 140, 140)', marginLeft: 6 }}
          ></CaretDownOutlined>
        </div>
      </Dropdown>
    );

    const handleSwitchToNote = () => {
      if (isSnapshotMode) {
        void trackEvent('tab_switch', { to: 'note' });
      }
      if (accounts.length === 0) {
        push('/preference/account');
        return;
      }
      if (pathname === '/snapshot' || pathname.startsWith('/preference')) {
        push('/');
      }
    };

    const handleSwitchToSnapshot = () => {
      if (!isSnapshotMode) {
        void trackEvent('tab_switch', { to: 'snapshot' });
      }
      if (!snapshotTabSeen) {
        setSnapshotTabSeen(true);
        localStorageService.set(SNAPSHOT_TAB_SEEN_KEY, '1');
      }
      if (pathname !== '/snapshot') {
        push('/snapshot');
      }
    };

    const modeTabs = (
      <div className={styles.modeTabs}>
        <div
          className={classNames(styles.modeTab, {
            [styles.modeTabActive]: !isSnapshotMode,
          })}
          onClick={handleSwitchToNote}
        >
          <FileTextOutlined />
          <FormattedMessage id="tool.tab.note" defaultMessage="Clip Notes" />
        </div>
        <div
          className={classNames(styles.modeTab, {
            [styles.modeTabActive]: isSnapshotMode,
          })}
          onClick={handleSwitchToSnapshot}
        >
          <InboxOutlined />
          {!snapshotTabSeen ? (
            <Badge dot color="#1890ff" offset={[4, 0]}>
              <span>
                <FormattedMessage id="tool.tab.snapshot" defaultMessage="Offline Snapshot" />
              </span>
            </Badge>
          ) : (
            <span>
              <FormattedMessage id="tool.tab.snapshot" defaultMessage="Offline Snapshot" />
            </span>
          )}
        </div>
      </div>
    );

    return (
      <ToolContainer onClickCloseButton={Container.get(IContentScriptService).hide}>
        {snapshotSupported && modeTabs}
        {isSnapshotMode ? (
          <SnapshotPanel
            snapshotAccounts={snapshotAccounts}
            defaultSnapshotAccountId={defaultSnapshotAccountId}
            onNavigate={push}
          />
        ) : (
          <>
            {header}
            <ToolExtensions
              extensions={toolExtensions}
              onClick={extension =>
                dispatch(
                  asyncRunExtension.started({
                    pathname,
                    extension,
                  })
                )
              }
            />
            <ClipExtension
              hasEditor={hasEditor}
              extensions={clipExtensions}
              onClick={router => push(router)}
              pathname={pathname}
            />
            <Section className={styles.section} title={<FormattedMessage id="tool.repository" />}>
              <RepositorySelect
                disabled={loadingAccount}
                loading={loadingAccount}
                repositories={repositories}
                onSelect={onRepositorySelect}
                style={{ width: '100%' }}
                dropdownMatchSelectWidth={true}
                value={repositoryId}
              />
            </Section>
          </>
        )}
        <Section>
          <div className={styles.toolbar}>
            <Button
              className={styles.toolbarButton}
              onClick={() => {
                if (pathname.startsWith('/preference')) {
                  push(
                    snapshotSupported && (isSnapshotMode || accounts.length === 0)
                      ? '/snapshot'
                      : '/'
                  );
                } else if (isSnapshotMode) {
                  push('/preference/account?tab=snapshot');
                } else {
                  push('/preference/account');
                }
              }}
            >
              <Observer>
                {() => (
                  <Badge dot={!configService.isLatestVersion}>
                    <SettingOutlined style={{ fontSize: 18 }} />
                  </Badge>
                )}
              </Observer>
            </Button>
            {!isSnapshotMode && dropdown}
          </div>
        </Section>
      </ToolContainer>
    );
  },
  (prevProps: PageProps, nextProps: PageProps) => {
    const selector = ({
      repositories,
      currentAccount,
      currentRepository,
      history,
      loadingAccount,
      locale,
      servicesMeta,
      accounts,
      hasEditor,
    }: PageProps) => {
      return {
        hasEditor,
        loadingAccount,
        currentRepository,
        repositories,
        currentAccount,
        pathname: history.location.pathname,
        search: history.location.search,
        locale,
        servicesMeta,
        accounts,
      };
    };
    return isEqual(selector(prevProps), selector(nextProps));
  }
);

export default connect(mapStateToProps)(Page as React.FC<PageProps>);
