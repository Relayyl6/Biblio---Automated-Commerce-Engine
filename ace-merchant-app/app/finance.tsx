import { useState } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import { CreditCard, Receipt, Share2, AlertTriangle, RefreshCw, MessageCircle } from 'lucide-react-native';
import { useColorScheme } from 'nativewind';
import { useFinanceData, useSendChatMessage, useDisputes, useResolveDispute } from '../src/api/client';
import { useAlert } from '../src/store/alertStore';
import { colors, radius, shadows, typography } from '../theme';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { FinanceSkeleton, InlineLoadingDots } from '../src/components/PulsingSkeleton';
import { EmptyState } from '../src/components/EmptyState';
import { StatusPill } from '../src/components/StatusPill';
import { MarketReceipt } from '../src/components/MarketReceipt';
import { StatTile } from '../src/components/StatTile';
import { safeHaptics } from '../src/utils/sanitizers';

export default function FinanceScreen() {
  const router = useRouter();
  const { data, isLoading, isError, error, refetch, isRefetching } = useFinanceData();
  const { data: disputes = [], refetch: refetchDisputes } = useDisputes();
  const resolveDispute = useResolveDispute();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const c = isDark ? colors.dark : colors.light;
  const alert = useAlert();
  const sendChatMessage = useSendChatMessage();
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'ledger' | 'margins' | 'disputes'>('ledger');

  const handleExportSummary = () => {
    const totalRev = (data?.reconciliation || []).reduce((acc: number, r: any) => acc + Number(r?.total || 0), 0);
    const pendingRev = Number(data?.receivables_total || 0);
    alert.info(
      'Ledger Summary',
      `Settled Revenue: ₦${totalRev.toLocaleString()}\nPending Receivables: ₦${pendingRev.toLocaleString()}\nActive Channels: ${(data?.reconciliation || []).length} payment sources\n\nI matched bank alerts and Paystack transfers into your shop books.`
    );
  };

  const handleSendReminder = async (o: any) => {
    if (!o?.customer_id) {
      alert.warning('No Customer Link', 'This order cannot be messaged because no WhatsApp customer ID is linked to it.');
      return;
    }
    const targetKey = o.id || o.name || 'reminder';
    setSendingId(targetKey);
    try {
      await sendChatMessage.mutateAsync({
        customerId: o.customer_id,
        text: o.draft_message || `Hello ${o.name || 'Customer'}, your invoice of ₦${Number(o.total_amount || 0).toLocaleString()} is awaiting payment.`,
      });
      alert.success('Reminder Sent', `Sent payment reminder to ${o.name || 'customer'} on WhatsApp.`);
    } catch (err: any) {
      alert.error('Failed to Send', err?.message || 'Could not send payment reminder.');
    } finally {
      setSendingId(null);
    }
  };

  if (isLoading) {
    return (
      <View style={{ backgroundColor: c.bg }} className="flex-1 pt-10">
        <FinanceSkeleton count={6} />
      </View>
    );
  }

  const hasReconciliation = (data?.reconciliation || []).length > 0;
  const hasOutstanding = (data?.outstanding || []).length > 0;
  const hasMargins = (data?.margins || []).length > 0;

  const totalSettled = (data?.reconciliation || []).reduce((acc: number, r: any) => acc + Number(r?.total || 0), 0);
  const totalOutstanding = Number(data?.receivables_total || 0);

  return (
    <View style={{ backgroundColor: c.bg }} className="flex-1">
      <ScreenHeader
        title="Money & Ledger"
        rightAction={
          <Pressable
            onPress={handleExportSummary}
            style={{ backgroundColor: c.surface, borderColor: c.border, ...shadows.sm }}
            className="w-10 h-10 rounded-full border items-center justify-center active:opacity-70"
          >
            <Share2 size={18} color={c.textPrimary} />
          </Pressable>
        }
      />

      {/* SegmentedTabs: Transfers | Margins | Disputes */}
      <View
        style={{ backgroundColor: c.wellBg, borderRadius: radius.pill }}
        className="mx-4 mb-3 p-1 flex-row items-center"
      >
        <Pressable
          onPress={() => { safeHaptics.impact(); setActiveTab('ledger'); }}
          style={{
            backgroundColor: activeTab === 'ledger' ? c.surface : 'transparent',
            borderRadius: radius.pill,
            ...(activeTab === 'ledger' ? shadows.sm : {}),
          }}
          className="flex-1 py-2 items-center justify-center"
        >
          <Text style={{ color: activeTab === 'ledger' ? c.textPrimary : c.textSecondary }} className="text-[11px] font-bold">
            Transfers
          </Text>
        </Pressable>
        <Pressable
          onPress={() => { safeHaptics.impact(); setActiveTab('margins'); }}
          style={{
            backgroundColor: activeTab === 'margins' ? c.surface : 'transparent',
            borderRadius: radius.pill,
            ...(activeTab === 'margins' ? shadows.sm : {}),
          }}
          className="flex-1 py-2 items-center justify-center"
        >
          <Text style={{ color: activeTab === 'margins' ? c.textPrimary : c.textSecondary }} className="text-[11px] font-bold">
            Margins
          </Text>
        </Pressable>
        <Pressable
          onPress={() => { safeHaptics.impact(); setActiveTab('disputes'); }}
          style={{
            backgroundColor: activeTab === 'disputes' ? c.surface : 'transparent',
            borderRadius: radius.pill,
            ...(activeTab === 'disputes' ? shadows.sm : {}),
          }}
          className="flex-1 py-2 items-center justify-center"
        >
          <Text style={{ color: activeTab === 'disputes' ? c.textPrimary : c.textSecondary }} className="text-[11px] font-bold">
            Disputes{disputes.length > 0 ? ` (${disputes.length})` : ''}
          </Text>
        </Pressable>
      </View>

      <ScrollView
        className="flex-1 px-4"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 120 }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => {
              void refetch();
              void refetchDisputes();
            }}
            tintColor={c.accent}
            colors={[c.accent]}
          />
        }
      >
        {/* Error Banner with Retry */}
        {isError && (
          <View style={{ backgroundColor: c.alertTint, borderColor: c.alert, borderRadius: radius.md }} className="p-4 border mb-4 flex-row items-center justify-between">
            <View className="flex-row items-center flex-1 mr-2">
              <AlertTriangle size={18} color={c.alert} />
              <Text style={{ color: c.alert }} className="text-xs font-semibold ml-2">
                {(error as any)?.message || 'Failed to refresh ledger.'}
              </Text>
            </View>
            <Pressable onPress={() => { void refetch(); }} style={{ backgroundColor: c.surface, borderColor: c.alert }} className="px-3 py-1.5 rounded-full border active:opacity-70 flex-row items-center">
              <RefreshCw size={12} color={c.alert} />
              <Text style={{ color: c.alert }} className="text-xs font-bold ml-1">Retry</Text>
            </Pressable>
          </View>
        )}

        {/* Figma Market Receipt Hero Summary */}
        <View className="mb-5">
          <MarketReceipt
            header="SHOP LEDGER SUMMARY"
            meta={`${(data?.reconciliation || []).length} active payment source(s)`}
            lines={[
              { label: 'Settled payments', amount: totalSettled, isCurrency: true },
              { label: 'Waiting for bank alert', amount: totalOutstanding, isCurrency: true },
            ]}
            totalLabel="Settled Balance"
            totalAmount={totalSettled}
            stamp={totalOutstanding > 0 ? 'HELD' : 'PAID'}
          />
        </View>

        {/* StatTile KPI Pair */}
        <View className="flex-row gap-3 mb-4">
          <StatTile
            icon={CreditCard}
            iconColor={c.settled}
            label="Settled"
            value={`₦${totalSettled.toLocaleString()}`}
            caption={`${(data?.reconciliation || []).length} channel(s)`}
          />
          <StatTile
            icon={Receipt}
            iconColor={totalOutstanding > 0 ? c.review : c.accent}
            label="Pending"
            value={`₦${totalOutstanding.toLocaleString()}`}
            caption={`${(data?.outstanding || []).length} awaiting alert`}
          />
        </View>

        {activeTab === 'ledger' ? (
          <>
            {/* Payment Reconciliation */}
            <View
              style={{
                backgroundColor: c.surface,
                borderColor: c.border,
                borderRadius: radius.md,
                ...shadows.sm,
              }}
              className="p-5 border mb-5"
            >
              <Text style={{ color: c.textPrimary }} className="text-lg font-bold tracking-tight mb-4">
                Bank Alerts & Channels
              </Text>
              {!hasReconciliation ? (
                <Text style={{ color: c.textSecondary }} className="text-sm">No paid orders yet.</Text>
              ) : (
                (data?.reconciliation || []).map((rec: any, idx: number) => (
                  <View
                    key={idx}
                    style={{
                      borderBottomColor: c.border,
                      borderBottomWidth: idx === (data?.reconciliation?.length || 0) - 1 ? 0 : 1,
                    }}
                    className="flex-row justify-between items-center py-3"
                  >
                    <View className="flex-row items-center">
                      <CreditCard size={18} color={c.accent} style={{ marginRight: 10 }} />
                      <View>
                        <Text style={{ color: c.textPrimary }} className="font-semibold capitalize text-sm">
                          {rec?.payment_method || 'Bank Transfer'}
                        </Text>
                        <Text style={{ color: c.textTertiary }} className="text-xs">
                          {Number(rec?.count || 0)} transactions
                        </Text>
                      </View>
                    </View>
                    <View className="items-end">
                      <Text style={{ color: c.settled, ...typography.mono }} className="font-bold text-sm mb-1">
                        +₦{Number(rec?.total || 0).toLocaleString()}
                      </Text>
                      <StatusPill label="Paid" tone="settled" />
                    </View>
                  </View>
                ))
              )}
            </View>

            {/* Pending Receivables */}
            <View
              style={{
                backgroundColor: c.surface,
                borderColor: c.border,
                borderRadius: radius.md,
                ...shadows.sm,
              }}
              className="p-5 border mb-5"
            >
              <Text style={{ color: c.textPrimary }} className="text-lg font-bold tracking-tight mb-4">
                Waiting to Pay ({(data?.outstanding || []).length})
              </Text>
              {!hasOutstanding ? (
                <Text style={{ color: c.textSecondary }} className="text-sm">No buyers owing right now.</Text>
              ) : (
                (data?.outstanding || []).map((o: any, idx: number) => (
                  <View
                    key={idx}
                    style={{
                      backgroundColor: c.wellBg,
                      borderColor: c.border,
                      borderRadius: radius.sm,
                    }}
                    className="mb-3 p-4 border"
                  >
                    <View className="flex-row justify-between items-center mb-2">
                      <Text style={{ color: c.textPrimary }} className="font-bold text-sm">
                        {o.name || 'Customer'}
                      </Text>
                      <Text style={{ color: c.review, ...typography.mono }} className="font-bold text-base">
                        ₦{Number(o.total_amount || 0).toLocaleString()}
                      </Text>
                    </View>
                    <Text style={{ color: c.textSecondary }} className="text-xs mb-3 italic">
                      "{o.draft_message || 'Awaiting bank transfer confirmation'}"
                    </Text>
                    <View className="flex-row items-center" style={{ gap: 8 }}>
                      <Pressable
                        onPress={() => handleSendReminder(o)}
                        disabled={sendingId === (o.id || o.name || 'reminder')}
                        style={{ backgroundColor: c.accent, borderRadius: radius.pill, height: 42 }}
                        className="flex-1 items-center justify-center active:opacity-85"
                      >
                        {sendingId === (o.id || o.name || 'reminder') ? (
                          <InlineLoadingDots color="#FFFFFF" />
                        ) : (
                          <Text style={{ color: '#FFFFFF' }} className="font-bold text-xs">
                            Send ₦{Number(o.total_amount || 0).toLocaleString()} reminder
                          </Text>
                        )}
                      </Pressable>
                      {o?.customer_id && (
                        <Pressable
                          onPress={() => router.push(`/chat/${encodeURIComponent(String(o.customer_id))}` as any)}
                          style={{ backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.pill, height: 42, width: 42 }}
                          className="border items-center justify-center active:opacity-80"
                          accessibilityLabel="Open customer chat"
                        >
                          <MessageCircle size={16} color={c.accent} />
                        </Pressable>
                      )}
                    </View>
                  </View>
                ))
              )}
            </View>
          </>
        ) : activeTab === 'margins' ? (
          /* Margin Analysis */
          <View
            style={{
              backgroundColor: c.surface,
              borderColor: c.border,
              borderRadius: radius.md,
              ...shadows.sm,
            }}
            className="p-5 border mb-6"
          >
            <Text style={{ color: c.textPrimary }} className="text-lg font-bold tracking-tight mb-4">
              Product Profit Margins
            </Text>
            {!hasMargins ? (
              <Text style={{ color: c.textSecondary }} className="text-sm">Add cost prices to view per-item profit margins.</Text>
            ) : (
              (data?.margins || []).map((m: any, idx: number) => (
                <View
                  key={idx}
                  style={{
                    borderBottomColor: c.border,
                    borderBottomWidth: idx === (data?.margins?.length || 0) - 1 ? 0 : 1,
                  }}
                  className="flex-row justify-between items-center py-3"
                >
                  <Text style={{ color: c.textPrimary }} className="flex-1 mr-2 text-sm font-medium" numberOfLines={1}>
                    {m?.name || 'Product'}
                  </Text>
                  <View className="items-end">
                    <Text style={{ color: c.settled, ...typography.mono }} className="font-bold text-sm">
                      +₦{Number(m?.margin || 0).toLocaleString()}
                    </Text>
                    <Text style={{ color: c.textSecondary, ...typography.mono }} className="text-xs">
                      Cost: ₦{Number(m?.cost || 0).toLocaleString()}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>
        ) : (
          /* Customer Order Disputes & Refund Queue */
          <View
            style={{
              backgroundColor: c.surface,
              borderColor: c.border,
              borderRadius: radius.md,
              ...shadows.sm,
            }}
            className="p-5 border mb-6"
          >
            <Text style={{ color: c.textPrimary }} className="text-lg font-bold tracking-tight mb-3">
              Order Disputes ({disputes.length})
            </Text>
            {disputes.length === 0 ? (
              <Text style={{ color: c.textSecondary }} className="text-sm leading-relaxed">
                No open refund disputes. Any flagged transfer or customer claim appears here for your approval.
              </Text>
            ) : (
              disputes.map((d) => (
                <View
                  key={d.id}
                  style={{ borderTopColor: c.border, borderTopWidth: 1 }}
                  className="py-3.5 gap-2"
                >
                  <View className="flex-row items-center justify-between">
                    <Text style={{ color: c.textPrimary }} className="text-sm font-bold flex-1 pr-2" numberOfLines={1}>
                      Order #{String(d.order_id || d.id).slice(0, 8)}
                    </Text>
                    <StatusPill
                      label={String(d.status || 'pending_review').replace(/_/g, ' ').toUpperCase()}
                      tone={d.status === 'approved' ? 'settled' : d.status === 'rejected' ? 'alert' : 'review'}
                    />
                  </View>
                  <Text style={{ color: c.textSecondary }} className="text-xs leading-relaxed">
                    {d.reason || 'Customer requested order review.'}
                  </Text>
                  <Text style={{ color: c.textPrimary, ...typography.mono }} className="text-sm font-bold">
                    Refund Claim: ₦{Number(d.refund_amount_ngn || 0).toLocaleString()}
                  </Text>
                  {d.status === 'pending_review' ? (
                    <View className="flex-row gap-2 pt-1">
                      <Pressable
                        onPress={async () => {
                          safeHaptics.impact();
                          try {
                            await resolveDispute.mutateAsync({ disputeId: d.id, decision: 'approve' });
                            alert.success('Dispute Approved', 'Refund decision recorded.');
                          } catch (e: any) {
                            alert.error('Error', e?.message || 'Could not approve dispute.');
                          }
                        }}
                        style={{ backgroundColor: c.accent, borderRadius: radius.pill }}
                        className="flex-1 py-2.5 items-center"
                      >
                        <Text className="text-white text-xs font-bold">Approve Refund</Text>
                      </Pressable>
                      <Pressable
                        onPress={async () => {
                          safeHaptics.impact();
                          try {
                            await resolveDispute.mutateAsync({ disputeId: d.id, decision: 'reject' });
                            alert.info('Dispute Rejected', 'Order dispute marked rejected.');
                          } catch (e: any) {
                            alert.error('Error', e?.message || 'Could not reject dispute.');
                          }
                        }}
                        style={{ backgroundColor: c.surfaceAlt, borderColor: c.border, borderRadius: radius.pill }}
                        className="flex-1 py-2.5 border items-center"
                      >
                        <Text style={{ color: c.danger }} className="text-xs font-bold">Reject</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              ))
            )}
          </View>
        )}

        {activeTab !== 'disputes' && !hasReconciliation && !hasOutstanding && !hasMargins && !isError && (
          <EmptyState
            beanState="blankOrder"
            title="No orders or transfers yet"
            subtitle="Paid orders, bank alerts, and profit margins will show up here once customers start buying."
          />
        )}
      </ScrollView>
    </View>
  );
}
