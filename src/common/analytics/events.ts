export type AnalyticsEventValue = string | number | boolean;

export type AnalyticsEventPayload = Record<string, AnalyticsEventValue | undefined>;

export interface AnalyticsEventsMap {
  clipper_open: {
    tab: 'note' | 'snapshot';
  };
  tab_switch: {
    to: 'note' | 'snapshot';
  };
  note_save: {
    service_type: string;
    result: 'success' | 'error';
  };
  account_add: {
    service_type: string;
  };
  snapshot_save: {
    snapshot_type: 'hamsterbase' | 'custom_api' | 'local_download';
    result: 'imported' | 'duplicate' | 'uploaded' | 'downloaded' | 'network_error' | 'error';
  };
  snapshot_fallback_download: {
    snapshot_type: 'hamsterbase' | 'custom_api' | 'local_download';
  };
  snapshot_account_save: {
    snapshot_type: 'hamsterbase' | 'custom_api' | 'local_download';
    mode: 'create' | 'edit';
    verified: boolean;
  };
  snapshot_cta_click: {
    target:
      | 'bind_hamsterbase'
      | 'download_client'
      | 'setup_docs'
      | 'quick_download'
      | 'custom_api';
  };
}

export type AnalyticsEventName = keyof AnalyticsEventsMap;
