import { Capacitor, registerPlugin } from '@capacitor/core';

export type NativeWidgetType = 'compact' | 'schedule';

export interface NativeWidgetSupport {
  canPin: boolean;
  compactCount: number;
  scheduleCount: number;
}

interface BunkWidgetPluginInterface {
  refreshWidgets: () => Promise<{ ok: boolean }>;
  getWidgetSupport: () => Promise<NativeWidgetSupport>;
  requestPinWidget: (options: {
    type: NativeWidgetType;
  }) => Promise<{ requested: boolean }>;
}

const BunkWidget = registerPlugin<BunkWidgetPluginInterface>('BunkWidget');

export async function refreshNativeWidgets(): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return;
  }
  try {
    await BunkWidget.refreshWidgets();
  } catch (err) {
    console.warn('Native widget refresh skipped:', err);
  }
}

export async function getNativeWidgetSupport(): Promise<NativeWidgetSupport> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    return { canPin: false, compactCount: 0, scheduleCount: 0 };
  }
  try {
    return await BunkWidget.getWidgetSupport();
  } catch {
    return { canPin: false, compactCount: 0, scheduleCount: 0 };
  }
}

export async function requestPinNativeWidget(
  type: NativeWidgetType
): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    throw new Error('Home screen widgets are only supported on Android.');
  }
  const res = await BunkWidget.requestPinWidget({ type });
  return Boolean(res?.requested);
}
