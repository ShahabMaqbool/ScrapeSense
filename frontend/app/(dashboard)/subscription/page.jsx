'use client';
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { subscriptionAPI } from '../../../lib/api';
import { CheckCircle, Loader2, X, Zap } from 'lucide-react';

const formatNumber = value => Number(value || 0).toLocaleString();

export default function SubscriptionPage() {
  const [subscription, setSubscription] = useState(null);
  const [plans, setPlans] = useState([]);
  const [upgrading, setUpgrading] = useState(false);
  const [error, setError] = useState('');

  const [checkoutPlan, setCheckoutPlan] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('card');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);

  useEffect(() => {
    let active = true;
    const fetchData = async () => {
      try {
        const [subRes, plansRes] = await Promise.all([
          subscriptionAPI.getStatus(),
          subscriptionAPI.getPlans(),
        ]);
        if (!active) return;
        setSubscription(subRes.data.subscription || subRes.data);
        setPlans(plansRes.data.plans || plansRes.data);
      } catch {
        if (active) setError('Failed to load subscription data. Please check the backend connection.');
      }
    };
    fetchData();
    return () => { active = false; };
  }, []);

  const openCheckout = (plan) => {
    setCheckoutPlan(plan);
    setPaymentMethod('card');
    setPaymentReference('');
    setPaymentConfirmed(false);
  };

  const closeCheckout = () => {
    if (upgrading) return;
    setCheckoutPlan(null);
    setPaymentConfirmed(false);
    setPaymentReference('');
  };

  const handleConfirmUpgrade = async (e) => {
    e.preventDefault();
    if (!paymentConfirmed) {
      toast.error('Please confirm billing details first.');
      return;
    }

    setUpgrading(true);
    try {
      const response = await subscriptionAPI.upgrade({
        plan: checkoutPlan?.tier || 'premium',
        payment_confirmed: true,
        payment_method: paymentMethod,
        payment_reference: paymentReference.trim() || `SIM-${Date.now()}`,
      });
      setSubscription(response.data.subscription);
      toast.success(response.data.message || 'Upgraded to Premium.');
      setCheckoutPlan(null);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to upgrade plan.');
    } finally {
      setUpgrading(false);
    }
  };

  if (error) {
    return (
      <div className="min-h-[calc(100vh-62px)] bg-[#0d0a1f] px-4 py-8 text-[#f3f1ff] sm:px-6">
        <div role="alert" className="mx-auto max-w-3xl rounded-[14px] border border-rose-300/20 bg-rose-300/10 px-4 py-3 text-[12px] text-rose-200">
          {error}
        </div>
      </div>
    );
  }

  if (!subscription) {
    return (
      <div className="flex min-h-[calc(100vh-62px)] items-center justify-center bg-[#0d0a1f]">
        <Loader2 className="h-6 w-6 animate-spin text-[#9d8aff]" />
      </div>
    );
  }

  const isPremium = subscription.subscription_tier === 'premium';
  const used = Number(subscription.scraping_used) || 0;
  const quota = Number(subscription.scraping_quota) || 0;
  const computedUsage = quota > 0 ? (used / quota) * 100 : 0;
  const usagePercentValue = Number(subscription.usage_percent ?? computedUsage);
  const usagePercent = Number.isFinite(usagePercentValue)
    ? Math.min(Math.max(usagePercentValue, 0), 100)
    : 0;

  return (
    <div className="min-h-[calc(100vh-62px)] bg-[#0d0a1f] text-[#f3f1ff]">
      <main className="mx-auto max-w-[1200px] space-y-4 px-4 pb-8 pt-6 sm:px-6 sm:pt-7">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[25px] font-bold leading-tight tracking-[-0.35px] text-[#f2f0ff] sm:text-[27px]">
              Plan &amp; Usage
            </h1>
            <p className="mt-1 text-[12px] text-[#aaa4c7]">Review your current quota and available plans.</p>
          </div>
          <span className="rounded-full border border-[#7664d2]/50 bg-[#392d73]/60 px-3.5 py-1.5 text-[10px] font-semibold text-[#d2ccff]">
            {isPremium ? 'Premium plan' : 'Free plan'}
          </span>
        </header>

        <section className="rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] p-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold text-[#f0efff]">Current usage</h2>
              <p className="mt-1 text-[10px] text-[#918aa9]">Scraping jobs used this month</p>
            </div>
            <span className={`rounded-full px-3 py-1 text-[10px] font-semibold ${
              isPremium
                ? 'border border-amber-300/20 bg-amber-300/10 text-amber-200'
                : 'border border-[#7664d2]/40 bg-[#392d73]/40 text-[#c5bcff]'
            }`}>
              {isPremium ? 'Premium' : 'Free plan'}
            </span>
          </div>

          <div className="mt-5 flex items-center justify-between gap-3 text-[12px]">
            <span className="text-[#d5d1e5]">Monthly scraping quota</span>
            <span className="font-semibold tabular-nums text-[#f0efff]">
              {formatNumber(used)} / {formatNumber(quota)}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Monthly scraping quota used"
            aria-valuenow={Math.round(usagePercent)}
            aria-valuemin="0"
            aria-valuemax="100"
            className="mt-2 h-2.5 overflow-hidden rounded-full bg-white/[0.1]"
          >
            <div
              className={`h-full rounded-full transition-[width] ${
                usagePercent > 80
                  ? 'bg-gradient-to-r from-rose-500 to-orange-400'
                  : 'bg-gradient-to-r from-[#694af4] to-[#4de0cf]'
              }`}
              style={{ width: `${usagePercent}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap justify-between gap-2 text-[10px] text-[#918aa9]">
            <span>{Math.round(usagePercent)}% used</span>
            <span>
              Resets: {subscription.quota_reset_date
                ? new Date(subscription.quota_reset_date).toLocaleDateString()
                : '—'}
            </span>
          </div>
        </section>

        <section aria-label="Available subscription plans" className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {plans.map(plan => {
            const isActive = subscription.subscription_tier === plan.tier;
            const isPremiumPlan = plan.tier === 'premium';
            return (
              <article
                key={plan.tier}
                className={`relative rounded-[17px] border bg-gradient-to-br p-5 shadow-[0_8px_24px_rgba(0,0,0,0.08)] ${
                  isPremiumPlan
                    ? 'border-[#7664d2]/60 from-[#272145] to-[#1d1935]'
                    : 'border-white/[0.08] from-[#1b192c] to-[#19162a]'
                }`}
              >
                {isPremiumPlan && (
                  <span className="absolute right-4 top-4 rounded-full border border-[#7664d2]/40 bg-[#392d73]/50 px-2.5 py-1 text-[9px] font-semibold text-[#c5bcff]">
                    Recommended
                  </span>
                )}

                <div className="pr-24">
                  <h3 className="text-[17px] font-bold capitalize text-[#f0efff]">{plan.tier}</h3>
                  <p className="mt-2 text-[30px] font-extrabold leading-none text-[#f0efff]">
                    ${plan.price_monthly}
                    <span className="ml-1 text-[11px] font-normal text-[#aaa4c7]">/ month</span>
                  </p>
                </div>

                <ul className="mt-5 space-y-3 text-[11px] text-[#d5d1e5]">
                  <li className="flex items-center gap-2">
                    <CheckCircle className="h-4 w-4 shrink-0 text-emerald-300" />
                    {formatNumber(plan.scraping_quota)} scraping jobs / month
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle className="h-4 w-4 shrink-0 text-emerald-300" />
                    AI contact classification
                  </li>
                  {isPremiumPlan && (
                    <li className="flex items-center gap-2">
                      <CheckCircle className="h-4 w-4 shrink-0 text-emerald-300" />
                      Priority support + advanced analytics
                    </li>
                  )}
                </ul>

                {isActive ? (
                  <button
                    type="button"
                    disabled
                    className="mt-6 h-10 w-full cursor-not-allowed rounded-[9px] border border-white/[0.1] bg-white/[0.04] text-[11px] font-semibold text-[#918aa9]"
                  >
                    Current plan
                  </button>
                ) : isPremiumPlan ? (
                  <button
                    type="button"
                    onClick={() => openCheckout(plan)}
                    disabled={upgrading}
                    className="mt-6 inline-flex h-10 w-full items-center justify-center gap-2 rounded-[9px] bg-gradient-to-r from-[#6845f4] to-[#8055ff] text-[11px] font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Zap className="h-4 w-4" />
                    Upgrade to Premium
                  </button>
                ) : null}
              </article>
            );
          })}
          {plans.length === 0 && (
            <p className="rounded-[14px] border border-white/[0.08] bg-[#1b192c] p-4 text-[11px] text-[#aaa4c7]">
              No subscription plans are available right now.
            </p>
          )}
        </section>
      </main>

      {checkoutPlan && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkout-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-[17px] border border-white/[0.12] bg-[#19162a] p-5 text-[#f3f1ff] shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="checkout-modal-title" className="text-[16px] font-bold text-[#f0efff]">
                  Confirm Premium Upgrade
                </h2>
                <p className="mt-1 text-[11px] text-[#aaa4c7]">
                  Plan: <span className="font-semibold capitalize text-[#d2ccff]">{checkoutPlan.tier}</span> —{' '}
                  <span className="font-semibold text-[#f0efff]">${checkoutPlan.price_monthly}/month</span> (
                  {formatNumber(checkoutPlan.scraping_quota)} scrapes/mo)
                </p>
              </div>
              <button
                type="button"
                onClick={closeCheckout}
                disabled={upgrading}
                aria-label="Close modal"
                className="rounded-lg p-1 text-[#918aa9] hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmUpgrade} className="mt-4 space-y-3 text-[11px]">
              <div>
                <label htmlFor="payment-method" className="block text-[#d5d1e5]">
                  Billing / Payment Method
                </label>
                <select
                  id="payment-method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[9px] border border-white/[0.12] bg-[#120f24] px-3 text-[#f0efff] outline-none focus:border-[#7664d2]"
                >
                  <option value="card">Card / Simulated Billing</option>
                  <option value="bank_transfer">Bank / Voucher Reference</option>
                </select>
              </div>

              <div>
                <label htmlFor="payment-ref" className="block text-[#d5d1e5]">
                  Payment / Receipt Reference (optional)
                </label>
                <input
                  id="payment-ref"
                  type="text"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="e.g. TXN-100245"
                  className="mt-1 h-9 w-full rounded-[9px] border border-white/[0.12] bg-[#120f24] px-3 text-[#f0efff] placeholder-[#6e6888] outline-none focus:border-[#7664d2]"
                />
              </div>

              <label className="flex cursor-pointer items-start gap-2 pt-1 text-[#d5d1e5]">
                <input
                  type="checkbox"
                  checked={paymentConfirmed}
                  onChange={(e) => setPaymentConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-white/20 accent-[#7664d2]"
                />
                <span>
                  I confirm billing details for upgrading to {formatNumber(checkoutPlan.scraping_quota)} monthly scraping jobs.
                </span>
              </label>

              <div className="mt-5 flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeCheckout}
                  disabled={upgrading}
                  className="h-9 rounded-[9px] border border-white/[0.12] bg-white/[0.04] px-4 font-semibold text-[#aaa4c7] hover:text-white disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={upgrading || !paymentConfirmed}
                  className="inline-flex h-9 items-center justify-center gap-2 rounded-[9px] bg-gradient-to-r from-[#6845f4] to-[#8055ff] px-4 font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {upgrading && <Loader2 className="h-4 w-4 animate-spin" />}
                  {upgrading ? 'Processing…' : 'Confirm & Upgrade'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}