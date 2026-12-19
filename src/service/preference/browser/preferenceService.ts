import { Inject, Service } from 'typedi';
import { observable } from 'mobx';
import { ISyncStorageService } from '@/service/common/storage';
import { IStorageService } from '@web-clipper/shared/lib/storage';
import {
  IPreferenceService,
  ANALYTICS_ENABLED_STORAGE_KEY,
} from '@/service/common/preference';
import type { IUserPreference, TIconColor } from '@/service/common/preference';

export function parseAnalyticsEnabled(raw: unknown): boolean {
  if (raw === false || raw === 'off' || raw === 'false' || raw === '0') {
    return false;
  }
  return true;
}

class PreferenceService implements IPreferenceService {
  @observable
  public userPreference: IUserPreference = {
    iconColor: 'dark',
    analyticsEnabled: true,
  };

  constructor(@Inject(ISyncStorageService) private syncStorageService: IStorageService) {
    this.syncStorageService.onDidChangeStorage((e) => {
      if (e === 'iconColor') {
        this.userPreference.iconColor = this.getIconColor();
      }
      if (e === ANALYTICS_ENABLED_STORAGE_KEY) {
        this.userPreference.analyticsEnabled = this.getAnalyticsEnabled();
      }
    });
  }

  init = async () => {
    try {
      this.userPreference.iconColor = this.getIconColor();
      this.userPreference.analyticsEnabled = this.getAnalyticsEnabled();
    } catch (_error) {
      console.log('Load Config Error');
    }
  };

  updateIconColor = async (color: TIconColor) => {
    await this.syncStorageService.set('iconColor', color);
  };

  updateAnalyticsEnabled = async (enabled: boolean) => {
    this.userPreference.analyticsEnabled = enabled;
    await this.syncStorageService.set(ANALYTICS_ENABLED_STORAGE_KEY, enabled ? 'on' : 'off');
  };

  private getIconColor = () => {
    return (this.syncStorageService.get('iconColor') as 'dark' | 'light' | 'auto' | null) ?? 'auto';
  };

  private getAnalyticsEnabled = () => {
    return parseAnalyticsEnabled(this.syncStorageService.get(ANALYTICS_ENABLED_STORAGE_KEY));
  };
}

Service(IPreferenceService)(PreferenceService);
