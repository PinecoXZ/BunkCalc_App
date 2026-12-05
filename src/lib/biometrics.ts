import { Capacitor } from '@capacitor/core';
import { BiometricAuth, BiometryType } from '@aparajita/capacitor-biometric-auth';

interface BiometricStatus {
  isAvailable: boolean;
  biometryType: 'fingerprint' | 'face' | 'none';
  reason?: string;
}

/**
 * Checks whether biometric hardware (Fingerprint / Face ID) is supported and enrolled on this device.
 */
export const checkBiometricAvailability = async (): Promise<BiometricStatus> => {
  if (!Capacitor.isNativePlatform()) {
    return {
      isAvailable: false,
      biometryType: 'none',
      reason: 'Biometric unlock is only available on native mobile builds',
    };
  }

  try {
    const info = await BiometricAuth.checkBiometry();
    if (info.isAvailable) {
      let type: 'fingerprint' | 'face' | 'none' = 'fingerprint';
      if (info.biometryType === BiometryType.faceId || info.biometryType === BiometryType.faceAuthentication) {
        type = 'face';
      }
      return {
        isAvailable: true,
        biometryType: type,
      };
    }
    return {
      isAvailable: false,
      biometryType: 'none',
      reason: info.reason || 'Biometrics not enrolled or unavailable',
    };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return {
      isAvailable: false,
      biometryType: 'none',
      reason: errorMsg || 'Biometrics not supported on this platform',
    };
  }
};

/**
 * Prompts the user with native Android BiometricPrompt (Fingerprint / Face ID).
 */
export const authenticateWithBiometrics = async (
  reason: string = 'Scan fingerprint to unlock BunkCalc'
): Promise<{ success: boolean; error?: string }> => {
  try {
    await BiometricAuth.authenticate({
      reason,
      cancelTitle: 'Use PIN Instead',
      allowDeviceCredential: true,
      iosFallbackTitle: 'Enter Passcode',
    });
    return { success: true };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      error: errorMsg || 'Biometric authentication cancelled or failed',
    };
  }
};
