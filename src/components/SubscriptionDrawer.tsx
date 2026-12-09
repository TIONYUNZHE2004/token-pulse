import { useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { Keycap, TactileSwitch } from './NotBoringPrimitives';
import type {
  BillingCycle,
  LifecycleMode,
  ProviderId,
  SubscriptionRecord,
  SubscriptionStatus,
} from '../types/models';

interface SubscriptionDrawerProps {
  record: SubscriptionRecord | null;
  isNew?: boolean;
  onClose: () => void;
  onSave: (record: SubscriptionRecord) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="nb-label">{label}</span>
      {children}
    </label>
  );
}

const inputCls = 'nb-input w-full h-10 px-3 text-[13.5px] font-semibold tabular-nums';

export function SubscriptionDrawer({ record, isNew = false, onClose, onSave, onDelete }: SubscriptionDrawerProps) {
  const [draft, setDraft] = useState<SubscriptionRecord | null>(record);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(record);
  }, [record]);

  if (!draft) return null;

  const submit = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45">
      <div className="nb-rise w-full max-w-[400px] h-full nb-chassis nb-grain rounded-l-[22px] flex flex-col">
        <div className="h-14 px-5 flex items-center justify-between shrink-0">
          <h3 className="font-display text-[22px] font-extrabold tracking-tight nb-ink">
            {isNew ? 'ADD PLAN' : draft.planName.toUpperCase()}
          </h3>
          <Keycap title="Close" onClick={onClose}>
            <X className="w-4 h-4" />
          </Keycap>
        </div>

        <div className="flex-1 overflow-y-auto px-5 pb-5 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Provider">
              <select
                value={draft.providerId}
                onChange={(e) => setDraft({ ...draft, providerId: e.target.value as ProviderId })}
                className={inputCls}
              >
                <option value="antigravity">Google AI (Antigravity)</option>
                <option value="claude">Claude Pro</option>
                <option value="chatgpt">ChatGPT Team</option>
              </select>
            </Field>
            <Field label="Status">
              <select
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value as SubscriptionStatus })}
                className={inputCls}
              >
                <option value="active">Active</option>
                <option value="cancelled">Cancelled</option>
                <option value="paused">Paused</option>
              </select>
            </Field>
          </div>

          <Field label="Plan name">
            <input
              type="text"
              value={draft.planName}
              onChange={(e) => setDraft({ ...draft, planName: e.target.value })}
              className={inputCls}
            />
          </Field>

          <div className="nb-module rounded-[16px] p-4 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Next renewal">
                <input
                  type="date"
                  value={draft.nextRenewalDate ?? ''}
                  onChange={(e) => setDraft({ ...draft, nextRenewalDate: e.target.value || null })}
                  className={inputCls}
                />
              </Field>
              <Field label="Plan expiry">
                <input
                  type="date"
                  value={draft.planExpiryDate ?? ''}
                  onChange={(e) => setDraft({ ...draft, planExpiryDate: e.target.value || null })}
                  className={inputCls}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Cycle">
                <select
                  value={draft.billingCycle}
                  onChange={(e) => setDraft({ ...draft, billingCycle: e.target.value as BillingCycle })}
                  className={inputCls}
                >
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="custom_days">Custom days</option>
                  <option value="one_time">One-time</option>
                </select>
              </Field>
              <Field label="Mode">
                <select
                  value={draft.lifecycleMode}
                  onChange={(e) => setDraft({ ...draft, lifecycleMode: e.target.value as LifecycleMode })}
                  className={inputCls}
                >
                  <option value="auto_renew">Auto-renew</option>
                  <option value="fixed_expiry">Fixed expiry</option>
                </select>
              </Field>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-semibold nb-ink">Auto-rollover date</span>
              <TactileSwitch
                checked={draft.autoRollover}
                onChange={(v) => setDraft({ ...draft, autoRollover: v })}
                label="Auto-rollover"
              />
            </div>
          </div>

          <div className="nb-module rounded-[16px] p-4 space-y-4">
            <Field label="Remind me">
              <select
                value={draft.alerts.alertDaysBefore}
                onChange={(e) =>
                  setDraft({ ...draft, alerts: { ...draft.alerts, alertDaysBefore: Number(e.target.value) } })
                }
                className={inputCls}
              >
                {[1, 3, 7, 14, 30].map((d) => (
                  <option key={d} value={d}>
                    {d} {d === 1 ? 'day' : 'days'} before
                  </option>
                ))}
              </select>
            </Field>
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-semibold nb-ink">Windows notification</span>
              <TactileSwitch
                checked={draft.alerts.desktopNotification}
                onChange={(v) => setDraft({ ...draft, alerts: { ...draft.alerts, desktopNotification: v } })}
                label="Windows notification"
              />
            </div>
          </div>

          <Field label="Manage subscription URL">
            <input
              type="url"
              value={draft.manageUrl ?? ''}
              onChange={(e) => setDraft({ ...draft, manageUrl: e.target.value || null })}
              placeholder="https://"
              className={inputCls}
            />
          </Field>
        </div>

        <div className="px-5 py-4 flex items-center justify-between shrink-0" style={{ borderTop: '1px solid var(--nb-stroke-divider)' }}>
          {!isNew && onDelete ? (
            <Keycap
              wide
              title="Delete"
              onClick={async () => {
                await onDelete(draft.id);
                onClose();
              }}
            >
              <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--nb-vermilion)' }} />
              <span style={{ color: 'var(--nb-vermilion)' }}>Delete</span>
            </Keycap>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Keycap wide title="Cancel" onClick={onClose}>
              Cancel
            </Keycap>
            <Keycap wide accent title="Save" onClick={() => void submit()} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </Keycap>
          </div>
        </div>
      </div>
    </div>
  );
}
