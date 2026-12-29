import { SYSTEM_ACCENT } from '../../app/core/accent';
import { NativeBar, NativeUi } from '../../app/core/native-ui';
import { LocalNetwork } from '../../app/core/nearby';
import { MobileNetwork, prepareServers } from '../native/servers';
import { PlatformTarget, WEB_TRAITS } from '../target';
import { IosNativeService, IosNativeUi, serversPlugin } from './native';

/**
 * The iOS app (Capacitor): Liquid Glass. Its tab bar is a real UITabBar (Liquid Glass drawn by
 * iOS 26), its confirmations, menus and notices are UIKit's (native.ts, the plugin
 * ThermoboxNative); the page draws the rest in the same material (shell-ios.css, theme-ios.css).
 */
export const TARGET: PlatformTarget = {
  name: 'ios',
  desktopOs: null,
  prepare: async () => prepareServers(serversPlugin),
  providers: [
    { provide: LocalNetwork, useClass: MobileNetwork },
    { provide: NativeUi, useClass: IosNativeUi },
    { provide: NativeBar, useClass: IosNativeService },
    // iOS gives no accent colour to the apps
    { provide: SYSTEM_ACCENT, useValue: { read: async () => null, why: $localize`iOS ne donne pas sa couleur d'accent aux applications.` } },
  ],
  rootComponents: [],
  rootOverlays: [],
  appearanceRows: [],
  preferenceGroups: [],
  traits: WEB_TRAITS,
};
