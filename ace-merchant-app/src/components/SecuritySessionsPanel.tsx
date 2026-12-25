import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';
import { useColorScheme } from 'nativewind';
import {
  Mail,
  ShieldCheck,
  Smartphone,
  LogOut,
  CheckCircle2,
  Send,
  RefreshCw,
} from 'lucide-react-native';
import { colors, radius } from '../../theme';
import {
  useMerchantConfig,
  useMerchantSessions,
  useRequestEmailChangeOtp,
  useRevokeOtherSessions,
  useVerifyEmailChangeOtp,
} from '../api/client';
import { useAlert } from '../store/alertStore';
import { safeHaptics } from '../utils/sanitizers';
import { InlineLoadingDots } from './PulsingSkeleton';

export function SecurityEmailSessionsPanel({ onSave }: { onSave: () => void }) {
  const { colorScheme } = useColorScheme();
  const c = colorScheme === 'dark' ? colors.dark : colors.light;
  const alert = useAlert();

  const { data: config } = useMerchantConfig();
  const { data: sessionsData, isLoading: sessionsLoading, refetch } = useMerchantSessions();
  const requestOtp = useRequestEmailChangeOtp();
  const verifyOtp = useVerifyEmailChangeOtp();
  const revokeOthers = useRevokeOtherSessions();

  const [newEmail, setNewEmail] = useState('');
  const [otpSentTo, setOtpSentTo] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [cooldownSec, setCooldownSec] = useState(0);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldownSec]);

  const currentEmail = sessionsData?.linkedEmail || config?.support_email || '';
  const emailVerified = Boolean(sessionsData?.emailVerified ?? config?.email_verified);
  const sessions = sessionsData?.sessions || [];

  const handleSendOtp = async (overrideEmail?: string) => {
    const clean = (overrideEmail ?? newEmail).trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      alert.warning('Invalid Email', 'Enter a valid email address (e.g. name@domain.com).');
      return;
    }
    safeHaptics.impact();
    try {
      await requestOtp.mutateAsync(clean);
      setOtpSentTo(clean);
      setOtpCode('');
      setCooldownSec(45);
      alert.success('Verification Code Sent', `We sent a 6-digit OTP to ${clean}. Enter it below to verify your email.`);
    } catch (e: any) {
      alert.error(
        'Could Not Send OTP',
        e?.response?.data?.error || e?.message || 'Check your connection and SMTP configuration.',
      );
    }
  };

  const handleVerifyOtp = async () => {
    const cleanEmail = (otpSentTo || newEmail).trim().toLowerCase();
    const cleanCode = otpCode.replace(/\D/g, '').trim();
    if (cleanCode.length !== 6) {
      alert.warning('6-Digit Code Required', 'Enter the 6-digit code sent to your new email address.');
      return;
    }
    safeHaptics.impact();
    try {
      await verifyOtp.mutateAsync({ newEmail: cleanEmail, code: cleanCode });
      setOtpSentTo(null);
      setNewEmail('');
      setOtpCode('');
      alert.success('Email Updated & Verified', `Your Biblio account email is now ${cleanEmail}.`);
      onSave();
    } catch (e: any) {
      alert.error(
        'Verification Failed',
        e?.response?.data?.error || e?.message || 'The code may be invalid or expired.',
      );
    }
  };

  const handleRevokeOthers = () => {
    alert.showConfirm({
      title: 'Sign Out All Other Devices?',
      message: 'This increments your session version and logs this security action in your Notification History. Your current phone stays signed in.',
      confirmLabel: 'Sign Out Others',
      destructive: true,
      onConfirm: async () => {
        try {
          const res = await revokeOthers.mutateAsync();
          alert.success('Other Sessions Revoked', `Session version bumped to v${res.sessionVersion}. Other devices must sign in again.`);
        } catch (e: any) {
          alert.error('Action Failed', e?.response?.data?.error || e?.message || 'Could not revoke sessions.');
        }
      },
    });
  };

  return (
    <View className="gap-5">
      {/* ── Change Email with OTP ── */}
      <View
        style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.lg }}
        className="p-5 border gap-4"
      >
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-2.5 flex-1">
            <View style={{ backgroundColor: c.accentSoft }} className="w-10 h-10 rounded-2xl items-center justify-center">
              <Mail size={19} color={c.accent} />
            </View>
            <View className="flex-1">
              <Text style={{ color: c.textPrimary }} className="font-bold text-base">
                Change Linked Email
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-xs">
                Verified via 6-digit OTP code
              </Text>
            </View>
          </View>
          <View
            style={{ backgroundColor: emailVerified ? c.settledTint : c.reviewTint }}
            className="px-2.5 py-1 rounded-full"
          >
            <Text style={{ color: emailVerified ? c.settled : c.review }} className="text-[10px] font-bold uppercase">
              {emailVerified ? 'Verified' : 'Unverified'}
            </Text>
          </View>
        </View>

        <View
          style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.sm }}
          className="px-3.5 py-3 border flex-row items-center justify-between gap-2"
        >
          <View className="flex-1">
            <Text style={{ color: c.textTertiary }} className="text-[10px] font-bold uppercase tracking-wider mb-0.5">
              Current Linked Email
            </Text>
            <Text style={{ color: c.textPrimary }} className="text-sm font-semibold" numberOfLines={1}>
              {currentEmail || 'No email linked yet'}
            </Text>
          </View>
          {!emailVerified && Boolean(currentEmail) && (
            <Pressable
              onPress={() => handleSendOtp(currentEmail)}
              disabled={requestOtp.isPending || cooldownSec > 0}
              style={{ backgroundColor: cooldownSec > 0 ? c.surfaceAlt : c.accent, borderRadius: radius.pill }}
              className="px-3 py-1.5 active:opacity-80"
            >
              <Text
                style={{ color: cooldownSec > 0 ? c.textSecondary : '#FFFFFF' }}
                className="text-[11px] font-bold"
              >
                {cooldownSec > 0 ? `${cooldownSec}s` : 'Verify Now'}
              </Text>
            </Pressable>
          )}
        </View>

        <View>
          <Text style={{ color: c.textSecondary }} className="text-xs font-semibold mb-1.5">
            New Email Address
          </Text>
          <TextInput
            value={newEmail}
            onChangeText={setNewEmail}
            placeholder="name@yourdomain.com"
            placeholderTextColor={c.textTertiary}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              backgroundColor: c.wellBg,
              borderColor: c.border,
              color: c.textPrimary,
              borderRadius: radius.sm,
              height: 48,
            }}
            className="border px-3.5 text-sm font-semibold"
          />
        </View>

        <Pressable
          onPress={() => handleSendOtp()}
          disabled={requestOtp.isPending || cooldownSec > 0}
          style={{
            backgroundColor: cooldownSec > 0 ? c.surfaceAlt : c.accent,
            borderRadius: radius.pill,
          }}
          className="h-11 flex-row items-center justify-center gap-2 active:opacity-85"
        >
          {requestOtp.isPending ? (
            <InlineLoadingDots color="#FFFFFF" />
          ) : (
            <>
              <Send size={15} color={cooldownSec > 0 ? c.textSecondary : '#FFFFFF'} />
              <Text
                style={{ color: cooldownSec > 0 ? c.textSecondary : '#FFFFFF' }}
                className="font-bold text-xs"
              >
                {cooldownSec > 0 ? `Resend OTP in ${cooldownSec}s` : otpSentTo ? 'Resend 6-Digit OTP' : 'Send 6-Digit OTP'}
              </Text>
            </>
          )}
        </Pressable>

        {otpSentTo && (
          <View
            style={{ backgroundColor: c.accentSoft, borderColor: `${c.accent}55`, borderRadius: radius.md }}
            className="p-4 border gap-3"
          >
            <Text style={{ color: c.textPrimary }} className="text-xs font-semibold leading-relaxed">
              Enter the 6-digit verification code sent to <Text className="font-bold">{otpSentTo}</Text>.
            </Text>
            <TextInput
              value={otpCode}
              onChangeText={(v) => setOtpCode(v.replace(/\D/g, '').slice(0, 6))}
              placeholder="123456"
              placeholderTextColor={c.textTertiary}
              keyboardType="number-pad"
              maxLength={6}
              style={{
                backgroundColor: c.surface,
                borderColor: c.accent,
                color: c.textPrimary,
                borderRadius: radius.sm,
                height: 50,
                letterSpacing: 8,
                textAlign: 'center',
              }}
              className="border text-lg font-extrabold"
            />
            <Pressable
              onPress={handleVerifyOtp}
              disabled={verifyOtp.isPending || otpCode.length !== 6}
              style={{ backgroundColor: c.settled, borderRadius: radius.pill }}
              className="h-11 flex-row items-center justify-center gap-2 active:opacity-85"
            >
              {verifyOtp.isPending ? (
                <InlineLoadingDots color="#FFFFFF" />
              ) : (
                <>
                  <CheckCircle2 size={16} color="#FFFFFF" />
                  <Text className="text-white font-bold text-xs">Verify & Update Email</Text>
                </>
              )}
            </Pressable>
          </View>
        )}
      </View>

      {/* ── Active Sessions & Devices ── */}
      <View
        style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.lg }}
        className="p-5 border gap-4"
      >
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-2.5 flex-1">
            <View style={{ backgroundColor: c.accentSoft }} className="w-10 h-10 rounded-2xl items-center justify-center">
              <ShieldCheck size={19} color={c.accent} />
            </View>
            <View className="flex-1">
              <Text style={{ color: c.textPrimary }} className="font-bold text-base">
                Active Sessions
              </Text>
              <Text style={{ color: c.textSecondary }} className="text-xs">
                Session v{sessionsData?.sessionVersion || 1}
                {sessionsData?.lastRevokedAt
                  ? ` · Revoked ${new Date(sessionsData.lastRevokedAt).toLocaleDateString()}`
                  : ' · No revocations yet'}
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => refetch()}
            style={{ backgroundColor: c.surfaceAlt }}
            className="p-2 rounded-full active:opacity-70"
          >
            <RefreshCw size={15} color={c.textSecondary} />
          </Pressable>
        </View>

        {sessionsLoading ? (
          <View className="py-4 items-center">
            <InlineLoadingDots color={c.accent} />
          </View>
        ) : (
          <View className="gap-2.5">
            {sessions.map((sess) => (
              <View
                key={sess.id}
                style={{ backgroundColor: c.wellBg, borderColor: c.border, borderRadius: radius.md }}
                className="p-3.5 border flex-row items-center gap-3"
              >
                <View style={{ backgroundColor: c.surfaceAlt }} className="w-9 h-9 rounded-xl items-center justify-center">
                  <Smartphone size={17} color={sess.isCurrent ? c.settled : c.accent} />
                </View>
                <View className="flex-1">
                  <Text style={{ color: c.textPrimary }} className="font-bold text-sm" numberOfLines={1}>
                    {sess.device}
                  </Text>
                  <Text style={{ color: c.textTertiary }} className="text-[11px] mt-0.5">
                    {sess.isCurrent ? 'Active now' : 'Connected'} · {sess.ipMasked}
                  </Text>
                </View>
                <View
                  style={{ backgroundColor: sess.isCurrent ? c.settledTint : c.accentSoft }}
                  className="px-2.5 py-1 rounded-full"
                >
                  <Text style={{ color: sess.isCurrent ? c.settled : c.accent }} className="text-[10px] font-bold uppercase">
                    {sess.isCurrent ? 'This Device' : 'Linked'}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        )}

        <Pressable
          onPress={handleRevokeOthers}
          disabled={revokeOthers.isPending}
          style={{
            backgroundColor: c.dangerSoft,
            borderColor: `${c.danger}44`,
            borderRadius: radius.pill,
          }}
          className="h-11 border flex-row items-center justify-center gap-2 active:opacity-80"
        >
          {revokeOthers.isPending ? (
            <InlineLoadingDots color={c.danger} />
          ) : (
            <>
              <LogOut size={15} color={c.danger} />
              <Text style={{ color: c.danger }} className="font-bold text-xs">
                Sign Out All Other Devices
              </Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
}
