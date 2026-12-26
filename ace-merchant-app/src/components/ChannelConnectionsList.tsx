import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, TextInput, Linking } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, ShieldCheck, Mail, MessageCircle, Camera, Video, AlertTriangle, Clock, ExternalLink } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { colors, radius } from '../../theme';
import {
  API_URL,
  usePairWhatsApp,
  useDisconnectWhatsApp,
  useConnectOfficialMetaWhatsApp,
  useMerchantConfig,
  useStatusSettings,
  useVendorStatus,
  useRecordConsent,
  useMerchantChannels,
  useConnectEmailChannel,
  useDisconnectEmailChannel,
} from '../api/client';
import { useAuthStore } from '../store/authStore';
import { useAlert } from '../store/alertStore';
import { InlineLoadingDots } from './PulsingSkeleton';
import { safeHaptics, normalizePhoneNumber, sanitizeDisplayPhone } from '../utils/sanitizers';

type Props = {
  initialOpenPairing?: boolean;
  compact?: boolean;
};

/**
 * Shared Channel Connections List (Part 4B & Part 5):
 * Single source of truth used on /hub, Profile, and Settings -> Connections.
 * Box-free ledger layout using spacing, typography, status dots, and hairline dividers.
 */
export function ChannelConnectionsList({ initialOpenPairing = false, compact = false }: Props) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const queryClient = useQueryClient();
  const alert = useAlert();
  const merchantId = useAuthStore((s) => s.merchantId);

  const { data: merchantConfig } = useMerchantConfig();
  const { data: statusSettings } = useStatusSettings();
  const { data: unifiedChannels } = useMerchantChannels();
  const [showPairing, setShowPairing] = useState(initialOpenPairing);
  const [waSetupMode, setWaSetupMode] = useState<'official_meta' | 'quick_connect'>('official_meta');
  const [showUpgradeMetaForm, setShowUpgradeMetaForm] = useState(false);
  const [metaPhoneNumberId, setMetaPhoneNumberId] = useState('');
  const [metaWabaId, setMetaWabaId] = useState('');
  const [metaAccessToken, setMetaAccessToken] = useState('');
  const [showEmailSheet, setShowEmailSheet] = useState(false);
  const [emailProviderChoice, setEmailProviderChoice] = useState<'forwarding' | 'gmail' | 'microsoft'>('forwarding');
  const [emailInput, setEmailInput] = useState('');
  const [acceptedEmailNdpa, setAcceptedEmailNdpa] = useState(false);
  const [acceptedQuickConnectRisk, setAcceptedQuickConnectRisk] = useState(false);
  const [phoneToPair, setPhoneToPair] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingSecondsLeft, setPairingSecondsLeft] = useState(120);

  const pairMutation = usePairWhatsApp();
  const disconnectMutation = useDisconnectWhatsApp();
  const metaConnectMutation = useConnectOfficialMetaWhatsApp();
  const connectEmailMutation = useConnectEmailChannel();
  const disconnectEmailMutation = useDisconnectEmailChannel();
  const recordConsent = useRecordConsent();
  const { data: vendorStatus } = useVendorStatus(undefined, showPairing && !!pairingCode);

  const waChannel = unifiedChannels?.channels?.find((ch) => ch.id === 'whatsapp');
  const emailChannel = unifiedChannels?.channels?.find((ch) => ch.id === 'email');

  useEffect(() => {
    if (initialOpenPairing) setShowPairing(true);
  }, [initialOpenPairing]);

  const isWhatsAppConnected = vendorStatus
    ? vendorStatus.connected === true || vendorStatus.dbStatus === 'connected'
    : statusSettings?.settings?.session_status === 'connected';

  const isOfficialMeta = Boolean(merchantConfig?.whatsapp_catalog_id);

  useEffect(() => {
    if (isWhatsAppConnected && pairingCode) {
      setPairingCode(null);
      alert.success('WhatsApp Connected', 'Your WhatsApp channel is now live and monitored by Biblo.');
    }
  }, [isWhatsAppConnected, pairingCode]);

  useEffect(() => {
    if (!pairingCode) return;
    setPairingSecondsLeft(120);
    const interval = setInterval(() => {
      setPairingSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [pairingCode]);

  const connectedPhoneNumber =
    sanitizeDisplayPhone(vendorStatus?.businessLineNumber) ||
    sanitizeDisplayPhone(statusSettings?.settings?.business_line_number) ||
    (isWhatsAppConnected
      ? sanitizeDisplayPhone(merchantConfig?.contact_phone) || sanitizeDisplayPhone(merchantConfig?.phone_number_id)
      : null);

  useEffect(() => {
    const cleanPhone =
      sanitizeDisplayPhone(merchantConfig?.contact_phone) ||
      sanitizeDisplayPhone(merchantConfig?.phone_number_id);
    if (!phoneToPair && cleanPhone) {
      setPhoneToPair(cleanPhone.replace(/^\+/, ''));
    }
  }, [merchantConfig?.contact_phone, merchantConfig?.phone_number_id]);

  const handleConnectOfficialMeta = async () => {
    if (!metaPhoneNumberId.trim() || !metaWabaId.trim() || !metaAccessToken.trim()) {
      alert.warning(
        'Missing Meta Credentials',
        'Enter your Phone Number ID, WhatsApp Business Account ID (WABA ID), and Permanent Access Token from Meta Business Suite.',
      );
      return;
    }
    try {
      const res = await metaConnectMutation.mutateAsync({
        phoneNumberId: metaPhoneNumberId.trim(),
        wabaId: metaWabaId.trim(),
        accessToken: metaAccessToken.trim(),
      });
      setMetaAccessToken('');
      setShowUpgradeMetaForm(false);
      safeHaptics.notification();
      alert.success(
        'Official Meta WhatsApp Connected',
        res?.displayPhone
          ? `Connected ${res.displayPhone} via Meta Cloud API (zero ban risk).`
          : 'Your Official Meta WhatsApp Cloud API channel is now live.',
      );
    } catch (e: any) {
      alert.error(
        'Meta Verification Failed',
        e?.response?.data?.error || e?.message || 'Could not verify credentials with Meta Graph API.',
      );
    }
  };

  const handlePair = async () => {
    if (!phoneToPair) return;
    const cleanPhone = normalizePhoneNumber(phoneToPair);
    if (!cleanPhone) {
      alert.warning('Invalid Phone Number', 'Enter a valid WhatsApp phone number (e.g. 2348012345678).');
      return;
    }
    if (!isWhatsAppConnected && !acceptedQuickConnectRisk) {
      alert.warning('Confirm Connection Notice', 'Please acknowledge the Quick Connect risk notice before linking.');
      return;
    }
    try {
      if (!isWhatsAppConnected && acceptedQuickConnectRisk) {
        await recordConsent
          .mutateAsync({
            consentType: 'quick_connect_tos',
            consentVersion: '2026-12-16',
            granted: true,
          })
          .catch(() => {});
      }
      const res = await pairMutation.mutateAsync(cleanPhone);
      if (res.code) {
        setPairingCode(res.code);
        queryClient.invalidateQueries({ queryKey: ['vendorStatus', merchantId] });
      }
    } catch (e: any) {
      alert.error(
        'Pairing Error',
        e?.response?.data?.error || e?.message || 'Could not start WhatsApp device pairing.',
      );
    }
  };

  const handleDisconnect = () => {
    alert.showConfirm({
      title: 'Disconnect WhatsApp?',
      message: 'Biblo will stop answering customer WhatsApp messages and delete your stored session credentials.',
      confirmLabel: 'Disconnect',
      destructive: true,
      onConfirm: async () => {
        try {
          await disconnectMutation.mutateAsync(vendorStatus?.vendorId);
          setPairingCode(null);
          alert.info('WhatsApp Disconnected', 'Your WhatsApp session was disconnected safely.');
        } catch (e: any) {
          alert.error('Disconnect Failed', e?.message || 'Could not disconnect WhatsApp session.');
        }
      },
    });
  };

  const whatsappStateLabel = isWhatsAppConnected
    ? isOfficialMeta
      ? 'Connected · Official'
      : 'Connected · Quick Connect'
    : vendorStatus?.lastError
    ? 'Needs attention'
    : pairingCode
    ? 'Connecting'
    : 'Not connected';

  const whatsappDotColor = isWhatsAppConnected
    ? c.settled
    : vendorStatus?.lastError
    ? c.alert
    : pairingCode
    ? c.review
    : c.textTertiary;

  const emailConnected = emailChannel
    ? emailChannel.status === 'connected'
    : Boolean(merchantConfig?.support_email);
  const emailForwardAddress =
    emailChannel?.forwardingAlias ||
    `leads+${(merchantId || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'merchant'}@inbound.biblo.ng`;

  useEffect(() => {
    if (!emailInput && (emailChannel?.accountLabel || merchantConfig?.support_email)) {
      setEmailInput(String(emailChannel?.accountLabel || merchantConfig?.support_email));
    }
  }, [emailChannel?.accountLabel, merchantConfig?.support_email]);

  return (
    <View>
      {/* 1. WhatsApp */}
      <View className="border-b" style={{ borderBottomColor: c.border }}>
        <Pressable
          onPress={() => {
            safeHaptics.impact();
            setShowPairing(!showPairing);
          }}
          className="py-3.5 flex-row items-center min-h-[52px] active:opacity-70"
          accessibilityRole="button"
          accessibilityLabel={`WhatsApp connection: ${whatsappStateLabel}`}
        >
          <MessageCircle size={20} color={isWhatsAppConnected ? c.settled : c.accent} style={{ marginRight: 14 }} />
          <View className="flex-1 pr-2">
            <View className="flex-row items-center">
              <Text style={{ color: c.textPrimary }} className="font-semibold text-base mr-1.5">
                WhatsApp
              </Text>
              {isWhatsAppConnected && <ShieldCheck size={14} color={c.settled} />}
            </View>
            <Text style={{ color: c.textSecondary }} className="text-[13px] mt-0.5" numberOfLines={1}>
              {isWhatsAppConnected
                ? `+${connectedPhoneNumber || 'Active'} · ${isOfficialMeta ? 'Official Cloud API' : 'Quick Connect · Healthy'}`
                : 'Connect Official Meta (recommended) or Quick Connect'}
            </Text>
          </View>
          <View className="flex-row items-center mr-1.5">
            {isWhatsAppConnected ? (
              <ShieldCheck size={14} color={whatsappDotColor} style={{ marginRight: 5 }} />
            ) : vendorStatus?.lastError ? (
              <AlertTriangle size={14} color={whatsappDotColor} style={{ marginRight: 5 }} />
            ) : (
              <Clock size={14} color={whatsappDotColor} style={{ marginRight: 5 }} />
            )}
            <Text style={{ color: whatsappDotColor }} className="text-[13px] font-semibold">
              {isWhatsAppConnected ? 'Connected' : vendorStatus?.lastError ? 'Attention' : 'Setup'}
            </Text>
          </View>
          <ChevronRight size={16} color={c.textTertiary} />
        </Pressable>

        {showPairing && !compact && (
          <View className="pb-4 pl-8 pr-1">
            {isWhatsAppConnected ? (
              <View className="mb-3">
                <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed mb-2">
                  {isOfficialMeta
                    ? 'Connected through Meta Cloud API. Works independently of your phone with zero ban risk.'
                    : 'Running on Quick Connect (faster to start, linked-device session). Keep your business safe from restrictions by upgrading to Official Meta when ready.'}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {!isOfficialMeta && (
                    <Pressable
                      onPress={() => setShowUpgradeMetaForm((v) => !v)}
                      style={{ backgroundColor: c.accent }}
                      className="px-3.5 py-2.5 rounded-full min-h-[44px] justify-center active:opacity-80"
                    >
                      <Text className="text-white text-xs font-bold">
                        {showUpgradeMetaForm ? 'Hide Official Setup' : 'Upgrade to Official Meta'}
                      </Text>
                    </Pressable>
                  )}
                  <Pressable
                    onPress={handleDisconnect}
                    disabled={disconnectMutation.isPending}
                    style={{ backgroundColor: c.alertTint }}
                    className="px-3.5 py-2.5 rounded-full min-h-[44px] justify-center active:opacity-80"
                  >
                    <Text style={{ color: c.alert }} className="text-xs font-bold">
                      {disconnectMutation.isPending ? 'Disconnecting...' : 'Disconnect'}
                    </Text>
                  </Pressable>
                </View>

                {!isOfficialMeta && showUpgradeMetaForm && (
                  <View className="mt-4 pt-3 border-t" style={{ borderTopColor: c.border }}>
                    <Text style={{ color: c.textPrimary }} className="text-xs font-bold mb-1">
                      Official Meta WhatsApp Cloud API (Recommended)
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed mb-3">
                      1. Open Meta Business Suite → WhatsApp → API Setup.{'\n'}
                      2. Copy your Phone Number ID, WABA ID, and System User Access Token.{'\n'}
                      3. Set Webhook URL to: {API_URL}/webhook/whatsapp
                    </Text>
                    <Pressable
                      onPress={() => Linking.openURL('https://developers.facebook.com/apps/')}
                      style={{ backgroundColor: c.wellBg, borderRadius: radius.sm }}
                      className="px-3 py-2.5 mb-3 flex-row items-center justify-between"
                    >
                      <Text style={{ color: c.accent }} className="text-xs font-bold">
                        Open Meta for Developers Console
                      </Text>
                      <ExternalLink size={14} color={c.accent} />
                    </Pressable>
                    <TextInput
                      style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                      className="px-3.5 py-2.5 mb-2 text-xs font-semibold min-h-[42px]"
                      placeholder="Phone Number ID (e.g. 104829384719283)"
                      placeholderTextColor={c.textTertiary}
                      value={metaPhoneNumberId}
                      onChangeText={setMetaPhoneNumberId}
                      autoCapitalize="none"
                    />
                    <TextInput
                      style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                      className="px-3.5 py-2.5 mb-2 text-xs font-semibold min-h-[42px]"
                      placeholder="WhatsApp Business Account ID (WABA ID)"
                      placeholderTextColor={c.textTertiary}
                      value={metaWabaId}
                      onChangeText={setMetaWabaId}
                      autoCapitalize="none"
                    />
                    <TextInput
                      style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                      className="px-3.5 py-2.5 mb-3 text-xs font-semibold min-h-[42px]"
                      placeholder="Permanent System User Access Token (EAA...)"
                      placeholderTextColor={c.textTertiary}
                      value={metaAccessToken}
                      onChangeText={setMetaAccessToken}
                      autoCapitalize="none"
                      secureTextEntry
                    />
                    <Pressable
                      onPress={handleConnectOfficialMeta}
                      disabled={metaConnectMutation.isPending}
                      style={{ backgroundColor: c.accent, borderRadius: radius.pill }}
                      className="h-11 items-center justify-center active:opacity-80"
                    >
                      {metaConnectMutation.isPending ? (
                        <InlineLoadingDots color="#FFFFFF" />
                      ) : (
                        <Text className="text-white font-bold text-xs">Verify & Connect Official Meta</Text>
                      )}
                    </Pressable>
                  </View>
                )}
              </View>
            ) : !pairingCode ? (
              <View>
                {/* Method Switcher: Official Meta (Recommended) vs Quick Connect */}
                <View className="flex-row mb-3 p-1 rounded-xl" style={{ backgroundColor: c.wellBg }}>
                  <Pressable
                    onPress={() => setWaSetupMode('official_meta')}
                    style={{
                      backgroundColor: waSetupMode === 'official_meta' ? c.surface : 'transparent',
                      borderRadius: 10,
                    }}
                    className="flex-1 py-2 items-center justify-center"
                  >
                    <Text
                      style={{ color: waSetupMode === 'official_meta' ? c.accent : c.textSecondary }}
                      className="text-xs font-bold"
                    >
                      Official Meta
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setWaSetupMode('quick_connect')}
                    style={{
                      backgroundColor: waSetupMode === 'quick_connect' ? c.surface : 'transparent',
                      borderRadius: 10,
                    }}
                    className="flex-1 py-2 items-center justify-center"
                  >
                    <Text
                      style={{ color: waSetupMode === 'quick_connect' ? c.textPrimary : c.textSecondary }}
                      className="text-xs font-bold"
                    >
                      Quick Connect
                    </Text>
                  </Pressable>
                </View>

                {waSetupMode === 'official_meta' ? (
                  <View>
                    <Text style={{ color: c.textPrimary }} className="text-xs font-bold mb-1">
                      Official Meta WhatsApp Cloud API (Recommended · Zero Ban Risk)
                    </Text>
                    <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed mb-3">
                      1. Open Meta Business Suite → WhatsApp → API Setup (or Meta for Developers).{'\n'}
                      2. Copy your Phone Number ID, WABA ID, and Permanent System User Access Token.{'\n'}
                      3. In Meta Webhooks, point Callback URL to:{'\n'}
                      {API_URL}/webhook/whatsapp
                    </Text>

                    <Pressable
                      onPress={() => Linking.openURL('https://developers.facebook.com/apps/')}
                      style={{ backgroundColor: c.wellBg, borderRadius: radius.sm }}
                      className="px-3.5 py-2.5 mb-3 flex-row items-center justify-between min-h-[42px]"
                    >
                      <Text style={{ color: c.accent }} className="text-xs font-bold">
                        Open Meta for Developers Console
                      </Text>
                      <ExternalLink size={14} color={c.accent} />
                    </Pressable>

                    <TextInput
                      style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                      className="px-3.5 py-3 mb-2 font-semibold text-xs min-h-[44px]"
                      placeholder="Phone Number ID (e.g. 104829384719283)"
                      placeholderTextColor={c.textTertiary}
                      value={metaPhoneNumberId}
                      onChangeText={setMetaPhoneNumberId}
                      autoCapitalize="none"
                    />
                    <TextInput
                      style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                      className="px-3.5 py-3 mb-2 font-semibold text-xs min-h-[44px]"
                      placeholder="WhatsApp Business Account ID (WABA ID)"
                      placeholderTextColor={c.textTertiary}
                      value={metaWabaId}
                      onChangeText={setMetaWabaId}
                      autoCapitalize="none"
                    />
                    <TextInput
                      style={{ backgroundColor: c.wellBg, color: c.textPrimary, borderRadius: radius.sm }}
                      className="px-3.5 py-3 mb-3 font-semibold text-xs min-h-[44px]"
                      placeholder="Permanent Access Token (EAA...)"
                      placeholderTextColor={c.textTertiary}
                      value={metaAccessToken}
                      onChangeText={setMetaAccessToken}
                      autoCapitalize="none"
                      secureTextEntry
                    />

                    <Pressable
                      onPress={handleConnectOfficialMeta}
                      disabled={metaConnectMutation.isPending}
                      style={{ backgroundColor: c.accent, borderRadius: radius.pill }}
                      className="h-11 items-center justify-center active:opacity-80"
                    >
                      {metaConnectMutation.isPending ? (
                        <InlineLoadingDots color="#FFFFFF" />
                      ) : (
                        <Text className="text-white font-bold text-sm">Verify & Connect Official Meta</Text>
                      )}
                    </Pressable>
                  </View>
                ) : (
                  <View>
                    <Text style={{ color: c.textPrimary }} className="text-xs font-bold mb-1">
                      Quick Connect (Faster to start, at your own risk)
                    </Text>
                <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed mb-3">
                  Links your phone via a one-time code. Because Quick Connect uses an unofficial linked-device method not endorsed by Meta, avoid spam or cold broadcasts — a restriction affects only your own number.
                </Text>

                <Pressable
                  onPress={() => setAcceptedQuickConnectRisk(!acceptedQuickConnectRisk)}
                  className="flex-row items-start py-2 mb-3 min-h-[44px]"
                >
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 6,
                      borderWidth: 1.5,
                      borderColor: acceptedQuickConnectRisk ? c.accent : c.textTertiary,
                      backgroundColor: acceptedQuickConnectRisk ? c.accent : 'transparent',
                      marginRight: 10,
                      marginTop: 1,
                    }}
                    className="items-center justify-center"
                  >
                    {acceptedQuickConnectRisk && <Text className="text-white text-xs font-bold">✓</Text>}
                  </View>
                  <Text style={{ color: c.textSecondary }} className="text-xs flex-1 leading-relaxed">
                    I understand Quick Connect carries WhatsApp restriction risk and will only reply to customers who message me first.
                  </Text>
                </Pressable>

                {vendorStatus?.lastError && (
                  <View className="flex-row items-center mb-3">
                    <AlertTriangle size={14} color={c.alert} style={{ marginRight: 6 }} />
                    <Text style={{ color: c.alert }} className="text-xs flex-1">
                      {vendorStatus.lastError}
                    </Text>
                  </View>
                )}

                <TextInput
                  style={{
                    backgroundColor: c.wellBg,
                    color: c.textPrimary,
                    borderRadius: radius.sm,
                  }}
                  className="px-3.5 py-3 mb-3 font-semibold text-sm min-h-[44px]"
                  placeholder="2348012345678"
                  placeholderTextColor={c.textTertiary}
                  value={phoneToPair}
                  onChangeText={setPhoneToPair}
                  keyboardType="phone-pad"
                />

                <Pressable
                  onPress={handlePair}
                  disabled={pairMutation.isPending}
                  style={{
                    backgroundColor: acceptedQuickConnectRisk ? c.accent : c.surfaceAlt,
                    borderRadius: radius.pill,
                  }}
                  className="h-11 items-center justify-center active:opacity-80"
                >
                  {pairMutation.isPending ? (
                    <InlineLoadingDots color="#FFFFFF" />
                  ) : (
                    <Text
                      style={{ color: acceptedQuickConnectRisk ? '#FFFFFF' : c.textTertiary }}
                      className="font-bold text-sm"
                    >
                      Get Pairing Code
                    </Text>
                  )}
                </Pressable>
                  </View>
                )}
              </View>
            ) : (
              <View className="py-2">
                <Text style={{ color: c.textSecondary }} className="text-xs mb-2 leading-relaxed">
                  Open WhatsApp → Settings → Linked Devices → Link with Phone Number, then enter:
                </Text>
                <Text style={{ color: c.textPrimary, letterSpacing: 6 }} className="text-3xl font-black mb-1">
                  {pairingCode}
                </Text>
                <Text style={{ color: pairingSecondsLeft > 20 ? c.textSecondary : c.alert }} className="text-xs mb-3">
                  {pairingSecondsLeft > 0
                    ? `Expires in ${Math.floor(pairingSecondsLeft / 60)}:${(pairingSecondsLeft % 60).toString().padStart(2, '0')}`
                    : 'Pairing code expired'}
                </Text>
                <View className="flex-row gap-2">
                  <Pressable
                    onPress={handlePair}
                    style={{ backgroundColor: c.accent }}
                    className="px-4 py-2.5 rounded-full min-h-[44px] justify-center"
                  >
                    <Text className="text-white font-bold text-xs">Regenerate Code</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setPairingCode(null)}
                    style={{ backgroundColor: c.surfaceAlt }}
                    className="px-4 py-2.5 rounded-full min-h-[44px] justify-center"
                  >
                    <Text style={{ color: c.textSecondary }} className="font-semibold text-xs">Cancel</Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>
        )}
      </View>

      {/* 2. Email (Part 5 unified entry inside existing channel list) */}
      <View className="border-b" style={{ borderBottomColor: c.border }}>
        <Pressable
          onPress={() => {
            safeHaptics.impact();
            setShowEmailSheet(!showEmailSheet);
          }}
          className="py-3.5 flex-row items-center min-h-[52px] active:opacity-70"
          accessibilityRole="button"
          accessibilityLabel={`Email channel: ${emailConnected ? 'Connected' : 'Not connected'}`}
        >
          <Mail size={20} color={emailConnected ? c.settled : c.textSecondary} style={{ marginRight: 14 }} />
          <View className="flex-1 pr-2">
            <Text style={{ color: c.textPrimary }} className="font-semibold text-base">
              Email
            </Text>
            <Text style={{ color: c.textSecondary }} className="text-[13px] mt-0.5" numberOfLines={1}>
              {emailConnected ? (emailChannel?.accountLabel || merchantConfig?.support_email || 'Connected') : 'Catch customer quotes & enquiries in your inbox'}
            </Text>
          </View>
          <View className="flex-row items-center mr-1.5">
            {emailConnected ? (
              <ShieldCheck size={14} color={c.settled} style={{ marginRight: 5 }} />
            ) : (
              <Clock size={14} color={c.textTertiary} style={{ marginRight: 5 }} />
            )}
            <Text style={{ color: emailConnected ? c.settled : c.textSecondary }} className="text-[13px] font-semibold">
              {emailConnected ? 'Connected' : 'Connect'}
            </Text>
          </View>
          <ChevronRight size={16} color={c.textTertiary} />
        </Pressable>

        {showEmailSheet && !compact && (
          <View className="pb-4 pl-8 pr-1">
            {emailConnected ? (
              <View>
                <Text style={{ color: c.textSecondary }} className="text-[13px] leading-relaxed mb-2">
                  Connected in {String(emailChannel?.provider || 'forwarding').toUpperCase()} mode ({emailChannel?.accountLabel || emailForwardAddress}). Outbound approved replies send via your configured email server (SMTP / Brevo / Mailjet). Forward incoming customer enquiries to {emailForwardAddress} — personal mail is skipped automatically.
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  <Pressable
                    onPress={() =>
                      alert.info(
                        'Biblo Forwarding Inbox',
                        `Forward customer enquiries from Gmail or Outlook to:\n\n${emailForwardAddress}\n\nNo mailbox password is required, and email bodies are never cached.`,
                      )
                    }
                    style={{ backgroundColor: c.accent }}
                    className="px-4 py-2.5 rounded-full min-h-[44px] justify-center active:opacity-80"
                  >
                    <Text className="text-white text-[13px] font-bold">Copy Alias</Text>
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      alert.showConfirm({
                        title: 'Disconnect Email?',
                        message: 'Biblo will wipe stored OAuth tokens and optionally delete stored email leads from this account.',
                        confirmLabel: 'Disconnect & Wipe Leads',
                        destructive: true,
                        onConfirm: async () => {
                          await disconnectEmailMutation.mutateAsync(true);
                          alert.info('Email Disconnected', 'Credentials and stored email leads were removed.');
                        },
                      })
                    }
                    style={{ backgroundColor: c.alertTint }}
                    className="px-4 py-2.5 rounded-full min-h-[44px] justify-center active:opacity-80"
                  >
                    <Text style={{ color: c.alert }} className="text-[13px] font-bold">
                      {disconnectEmailMutation.isPending ? 'Disconnecting...' : 'Disconnect'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View>
                <Text style={{ color: c.textSecondary }} className="text-[13px] leading-relaxed mb-2">
                  Pick how you want customer quotes and enquiries routed into your Biblo Lead Inbox:
                </Text>
                <View className="flex-row flex-wrap gap-2 mb-3">
                  {([
                    { id: 'forwarding', label: 'Forwarding Alias (Ready)' },
                    { id: 'gmail', label: 'Gmail (OAuth Setup Needed)' },
                    { id: 'microsoft', label: 'Outlook (OAuth Setup Needed)' },
                  ] as const).map((opt) => {
                    const active = emailProviderChoice === opt.id;
                    return (
                      <Pressable
                        key={opt.id}
                        onPress={() => setEmailProviderChoice(opt.id)}
                        style={{
                          backgroundColor: active ? c.accentSoft : c.surfaceAlt,
                          borderColor: active ? c.accent : 'transparent',
                          borderWidth: 1,
                        }}
                        className="px-3 py-2 rounded-full min-h-[40px] justify-center"
                      >
                        <Text style={{ color: active ? c.accent : c.textSecondary }} className="text-[13px] font-semibold">
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <TextInput
                  value={emailInput}
                  onChangeText={setEmailInput}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  placeholder="yourshop@gmail.com (for replies)"
                  placeholderTextColor={c.textTertiary}
                  style={{ backgroundColor: c.surfaceAlt, color: c.textPrimary, borderRadius: radius.md }}
                  className="px-3.5 py-2.5 text-sm mb-2.5 min-h-[44px]"
                />

                <Pressable
                  onPress={() => setAcceptedEmailNdpa(!acceptedEmailNdpa)}
                  className="flex-row items-start py-1.5 mb-2.5"
                >
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 6,
                      borderWidth: 1.5,
                      borderColor: acceptedEmailNdpa ? c.accent : c.textTertiary,
                      backgroundColor: acceptedEmailNdpa ? c.accent : 'transparent',
                      marginRight: 10,
                      marginTop: 1,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {acceptedEmailNdpa && <Text className="text-white text-[12px] font-bold">✓</Text>}
                  </View>
                  <Text style={{ color: c.textSecondary }} className="text-[13px] flex-1 leading-snug">
                    NDPA 2023 notice: Biblo reads only customer enquiry emails, skips personal mail, never caches email content, and lets you disconnect & delete data anytime.
                  </Text>
                </Pressable>

                <Pressable
                  onPress={async () => {
                    if (!acceptedEmailNdpa) {
                      alert.warning('Consent Required', 'Please confirm the NDPA privacy notice before connecting Email.');
                      return;
                    }
                    try {
                      await connectEmailMutation.mutateAsync({
                        provider: emailProviderChoice,
                        emailAddress: emailInput.trim() || undefined,
                        consentAccepted: true,
                        consentVersion: '2026-12-16',
                      });
                      alert.success(
                        'Email Connected',
                        emailProviderChoice === 'forwarding'
                          ? `Forward customer emails to ${emailForwardAddress} — enquiries appear automatically in Inbox.`
                          : `${emailProviderChoice.toUpperCase()} lead channel activated with enquiry filtering.`,
                      );
                    } catch (e: any) {
                      alert.error('Connection Failed', e?.message || 'Could not activate Email channel.');
                    }
                  }}
                  disabled={connectEmailMutation.isPending}
                  style={{ backgroundColor: c.accent }}
                  className="px-4 py-2.5 rounded-full min-h-[44px] items-center justify-center self-start active:opacity-80"
                >
                  <Text className="text-white text-[13px] font-bold">
                    {connectEmailMutation.isPending ? 'Connecting...' : 'Connect Email Channel'}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        )}
      </View>

      {/* 3. Instagram (Coming Soon — clearly marked and untappable) */}
      <View
        className="py-3.5 flex-row items-center border-b min-h-[52px]"
        style={{ borderBottomColor: c.border, opacity: 0.6 }}
        accessibilityLabel="Instagram DMs — Coming soon"
      >
        <Camera size={20} color={c.textTertiary} style={{ marginRight: 14 }} />
        <View className="flex-1">
          <Text style={{ color: c.textPrimary }} className="font-semibold text-base">
            Instagram DMs
          </Text>
          <Text style={{ color: c.textSecondary }} className="text-[13px] mt-0.5">
            Reply to comments and DMs automatically
          </Text>
        </View>
        <Text style={{ color: c.textTertiary }} className="text-[13px] font-semibold">
          Coming soon
        </Text>
      </View>

      {/* 4. TikTok Shop (Coming Soon — clearly marked and untappable) */}
      <View
        className="py-3.5 flex-row items-center min-h-[52px]"
        style={{ opacity: 0.6 }}
        accessibilityLabel="TikTok Shop — Coming soon"
      >
        <Video size={20} color={c.textTertiary} style={{ marginRight: 14 }} />
        <View className="flex-1">
          <Text style={{ color: c.textPrimary }} className="font-semibold text-base">
            TikTok Shop
          </Text>
          <Text style={{ color: c.textSecondary }} className="text-[13px] mt-0.5">
            Sync inventory and orders
          </Text>
        </View>
        <Text style={{ color: c.textTertiary }} className="text-[13px] font-semibold">
          Coming soon
        </Text>
      </View>
    </View>
  );
}
