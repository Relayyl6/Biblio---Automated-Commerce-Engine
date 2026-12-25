import React from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../theme';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import {
  DispatchApiKeysPanel,
  ToneCalibrationPanel,
  LedgerWebhooksPanel,
  StoreProfilePanel,
  DeveloperApiKeysPanel,
  StatusAutomationPanel,
  PlanPanel,
  VoiceCallSettingsPanel,
} from '../../src/components/SettingsPanels';
import { OutsideAppStudioPanel } from '../../src/components/OutsideAppStudioPanel';
import { SecurityEmailSessionsPanel } from '../../src/components/SecuritySessionsPanel';

export type SettingsPanelKey =
  | 'dispatch'
  | 'tone'
  | 'ledger'
  | 'profile'
  | 'developer'
  | 'status'
  | 'plan'
  | 'voice_calls'
  | 'outside_app'
  | 'security';

const PANEL_META: Record<SettingsPanelKey, { title: string; subtitle: string }> = {
  dispatch: { title: 'Dispatch API Keys', subtitle: 'Gokada, Kwik and MAX logistics credentials.' },
  tone: { title: 'Tone & Dialect Calibration', subtitle: "Adjust Biblo's Pidgin mix and politeness style." },
  ledger: { title: 'Bank Accounts & Payouts', subtitle: 'Connect a bank account or Paystack for instant alerts.' },
  profile: { title: 'Store & Business Profile', subtitle: 'Store identity, owner details, pickup address & policies.' },
  developer: { title: 'Developer API Keys', subtitle: 'Override platform defaults with your own provider keys.' },
  status: { title: 'WhatsApp Status Engine', subtitle: 'Smart ranking strategy, auto-broadcast cycles & instant pushes.' },
  plan: { title: 'Subscription & Features', subtitle: 'Your active plan and unlocked platform capabilities.' },
  voice_calls: { title: 'Autonomous Voice Calling', subtitle: 'Call triggers, vendor pre-approval & speech previews.' },
  outside_app: { title: 'Outside-App & Desktop Widget', subtitle: 'Gemini-style floating orb, external reply training & live widget appearance.' },
  security: { title: 'Email, OTP & Active Sessions', subtitle: 'Verify email changes via 6-digit OTP and manage signed-in devices.' },
};

export default function SettingsDetailPage() {
  const router = useRouter();
  const { panel } = useLocalSearchParams<{ panel: string }>();
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const insets = useSafeAreaInsets();

  const panelKey = (panel as SettingsPanelKey) || 'profile';
  const meta = PANEL_META[panelKey] || PANEL_META.profile;

  const handleDone = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/settings' as any);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScreenHeader
        title={meta.title}
        subtitle={meta.subtitle}
        variant="bar"
        onBack={handleDone}
      />
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 16 : 0}
      >
        <ScrollView
          className="flex-1 px-4 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 32 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {panelKey === 'dispatch' && <DispatchApiKeysPanel onSave={handleDone} />}
          {panelKey === 'tone' && <ToneCalibrationPanel onSave={handleDone} />}
          {panelKey === 'ledger' && <LedgerWebhooksPanel onSave={handleDone} />}
          {panelKey === 'profile' && <StoreProfilePanel onSave={handleDone} />}
          {panelKey === 'developer' && <DeveloperApiKeysPanel onSave={handleDone} />}
          {panelKey === 'status' && <StatusAutomationPanel onSave={handleDone} />}
          {panelKey === 'plan' && <PlanPanel onSave={handleDone} />}
          {panelKey === 'voice_calls' && <VoiceCallSettingsPanel onSave={handleDone} />}
          {panelKey === 'outside_app' && <OutsideAppStudioPanel onSave={handleDone} />}
          {panelKey === 'security' && <SecurityEmailSessionsPanel onSave={handleDone} />}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
