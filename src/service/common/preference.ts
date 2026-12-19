import { Token } from 'typedi';

export type TIconColor = 'dark' | 'light' | 'auto';

export const ANALYTICS_ENABLED_STORAGE_KEY = 'analyticsEnabled';

export interface IUserPreference {
  iconColor: TIconColor;
  analyticsEnabled: boolean;
}

export interface IPreferenceService {
  userPreference: IUserPreference;
  init: () => Promise<void>;

  updateIconColor(color: TIconColor): Promise<void>;
  updateAnalyticsEnabled(enabled: boolean): Promise<void>;
}

export const IPreferenceService = new Token<IPreferenceService>();
