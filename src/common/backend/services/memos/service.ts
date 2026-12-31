import { DocumentService } from '../../index';
import { extend, RequestMethod, ResponseError } from 'umi-request';
import { CompleteStatus } from '../interface';
import { Repository } from '@/common/backend/services/interface';
import {
	MemosBackendServiceConfig,
	MemoCreateDocumentRequest,
	MemosUserResponse,
	MemosUserInfo
} from './interface';


export default class MemosDocumentService implements DocumentService {
  private request: RequestMethod;
  private apiPrefix = 'v1/';
  private origin: string;
	private UserInfo: MemosUserInfo | null;

  constructor({ accessToken, origin }: MemosBackendServiceConfig) {
    const realHost = (origin || 'https://demo.usememos.com').replace(/\/+$/, '');
    this.request = extend({
      prefix: `${realHost}/api/`,
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 5000,
    });
    this.request.interceptors.response.use(async response => {
      if (!response.ok) {
        const json = await response.clone().json().catch(() => ({}));
        const message = `(${response.status}) Err_id=${json?.code || ''}: ${json?.message || response.statusText}`;
        throw Object.assign(new Error(message), { response });
      }
      return response;
    });
    this.origin = realHost;
    this.UserInfo = null;
  }

  getId = () => {
		return '0';
	};

  private async currentUser(): Promise<MemosUserResponse> {
    try {
      const { user } = await this.request.get<{ user: MemosUserResponse }>(`${this.apiPrefix}auth/me`);
      return user;
    } catch (error) {
      const status = (error as ResponseError).response?.status;
      if (this.apiPrefix && status === 410) {
        // Newer servers retire all /api/v1 routes together.
        const { user } = await this.request.get<{ user: MemosUserResponse }>('auth/me');
        this.apiPrefix = '';
        return user;
      }
      if (this.apiPrefix && (status === 404 || status === 405)) {
        // Older versions return the user directly from POST /auth/status.
        return this.request.post<MemosUserResponse>('v1/auth/status');
      }
      throw error;
    }
  }

  getUserInfo = async (): Promise<MemosUserInfo> => {
    const response = await this.currentUser();
    if (!response?.username) {
      throw new Error('Memos did not return an authenticated user.');
    }

    const MemosUserInfo: MemosUserInfo = {
      name: response.username || 'Memos User',
      avatar: response.avatarUrl
        ? `${this.origin}${response.avatarUrl}`
        : 'https://demo.usememos.com/full-logo.webp',
      homePage: this.origin,
      description: response.description || 'Memos User',
    };

    this.UserInfo = MemosUserInfo;
    return MemosUserInfo;
  };

  private addTag = (tags: string, content: string): string => {
    const tagArray = tags.split(',').map(tag => tag.trim()).filter(tag => tag);
    const formattedTags = tagArray.map(tag => `#${tag}`).join(' ');
    return `${content}\n${formattedTags}`;
  };

  createDocument = async (
    info: MemoCreateDocumentRequest
  ): Promise<CompleteStatus> => {
    if (!this.UserInfo) {
      this.UserInfo = await this.getUserInfo();
    }

    if (info.tags) {
      info.content = this.addTag(info.tags, info.content);
    }

    await this.request.post(`${this.apiPrefix}memos`, {
      data: {
        content: info.content,
        visibility: info.visibility || 'PRIVATE',
      },
    });

    return {
      href: `${this.origin}/u/${this.UserInfo.name}`,
    };
  };

  getRepositories = async (): Promise<Repository[]> => {
    return [{
      id: 'memos_default',
      name: '默认分区 Default Repo',
      groupId: 'memos',
      groupName: '默认分组 Defualt Group',
    }];
  };
}
