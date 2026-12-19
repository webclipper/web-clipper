interface WebClipperConfig {
  icon: string;
  iconDark: string;
  yuqueClientId: string;
  yuqueCallback: string;
  yuqueScope: string;
  oneNoteCallBack: string;
  oneNoteClientId: string;
  analyticsEndpoint: string;
  analyticsWebsiteId: string;
}

export interface RemoteConfig {
  iconfont: string;
  chromeWebStoreVersion: string;
}

let config: WebClipperConfig = {
  icon: 'icons/icon.png',
  iconDark: 'icons/icon-dark.png',
  yuqueClientId: 'D1AwzCeDPLFWGfcGv7ze',
  yuqueCallback: 'http://webclipper-oauth.yfd.im/yuque_oauth',
  yuqueScope: 'doc,group,repo,attach_upload',
  oneNoteClientId: '563571ad-cfcd-442a-aa34-046bad24b1b6',
  oneNoteCallBack: 'https://webclipper-oauth.yfd.im/onenote_oauth',
  // Umami Cloud 上报地址与 Website ID（通过 CORS fetch 直连 /api/send，不加载远程脚本、不增加 host_permissions）
  analyticsEndpoint: 'https://gateway.umami.is/api/send',
  analyticsWebsiteId: '31273a14-0106-40ce-821f-5adf9c518ef4',
};

if (process.env.NODE_ENV === 'development') {
  config = Object.assign({}, config, {
    icon: 'icons/icon-dev.png',
  });
}

export default config;
