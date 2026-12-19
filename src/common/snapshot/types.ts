export type SnapshotAccountType = 'hamsterbase' | 'custom_api' | 'local_download';

export interface SnapshotAccount {
  id: string;
  type: SnapshotAccountType;
  name: string;
  endpoint?: string;
  token?: string;
  libraryScope?: string;
  fileFieldName?: string;
}

export type SnapshotConnectionTestResult =
  | { ok: true }
  | {
      ok: false;
      code:
        | 'unauthorized'
        | 'library_not_open'
        | 'no_open_library'
        | 'network_error'
        | 'http_error';
      status?: number;
      message?: string;
    };

export type SnapshotUploadResult =
  | {
      ok: true;
      status: 'imported' | 'duplicate' | 'uploaded';
      id?: string;
    }
  | {
      ok: false;
      code:
        | 'unauthorized'
        | 'library_not_open'
        | 'no_open_library'
        | 'payload_too_large'
        | 'invalid_content'
        | 'network_error'
        | 'http_error';
      status?: number;
      message?: string;
      isNetworkError?: boolean;
    };
