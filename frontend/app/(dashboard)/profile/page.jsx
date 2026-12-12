'use client';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import { authAPI, profileAPI } from '../../../lib/api';
import {
  Building2,
  Briefcase,
  CheckCircle,
  Loader2,
  Mail,
  MapPin,
  User,
  XCircle,
} from 'lucide-react';

function ProfilePageContent() {
  const searchParams = useSearchParams();
  const [user, setUser] = useState(null);
  const [form, setForm] = useState({ full_name: '', business_name: '', industry: '', target_city: '' });
  const [saving, setSaving] = useState(false);
  const [gmailLoading, setGmailLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const gmail = searchParams.get('gmail');
    if (gmail === 'success') toast.success('Gmail account linked successfully!');
    if (gmail === 'error') toast.error('Failed to link Gmail. Please try again.');

    authAPI.getMe()
      .then(res => {
        if (!active) return;
        const account = res.data.user;
        setUser(account);
        setForm({
          full_name: account.full_name || '',
          business_name: account.business_name || '',
          industry: account.industry || '',
          target_city: account.target_city || '',
        });
      })
      .catch(() => {
        if (active) toast.error('Failed to load profile information.');
      });

    return () => { active = false; };
  }, []);

  const handleChange = event => {
    setForm(current => ({ ...current, [event.target.name]: event.target.value }));
  };

  const handleSave = async event => {
    event.preventDefault();
    setSaving(true);
    try {
      await profileAPI.update(form);
      toast.success('Profile updated successfully');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  const handleGmailBind = async () => {
    setGmailLoading(true);
    try {
      const res = await profileAPI.getGmailUrl();
      window.location.href = res.data.auth_url;
    } catch {
      toast.error('Failed to get Gmail authorization URL');
      setGmailLoading(false);
    }
  };

  const handleGmailUnbind = async () => {
    try {
      await profileAPI.unbindGmail();
      setUser(current => current ? { ...current, gmail_bound_email: null } : current);
      toast.success('Gmail account unlinked');
    } catch {
      toast.error('Failed to unlink Gmail');
    }
  };

  if (!user) {
    return (
      <div className="flex min-h-[300px] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[#9d8aff]" />
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-62px)] bg-[#0d0a1f] text-[#f3f1ff]">
      <main className="mx-auto max-w-[1200px] space-y-4 px-4 pb-8 pt-6 sm:px-6 sm:pt-7">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[25px] font-bold leading-tight tracking-[-0.35px] text-[#f2f0ff] sm:text-[27px]">
              Profile &amp; Billing
            </h1>
            <p className="mt-1 text-[12px] text-[#aaa4c7]">Manage your account details and connected services.</p>
          </div>
          <span className="rounded-full border border-[#7664d2]/40 bg-[#392d73]/40 px-3 py-1.5 text-[10px] font-semibold text-[#c5bcff]">
            Account settings
          </span>
        </header>

        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[1.25fr_0.85fr]">
          <section className="rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] p-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:p-5">
            <div className="mb-5 flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#392d73]/60 text-[#b8aaff]">
                <User className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-[14px] font-semibold text-[#f0efff]">Personal &amp; business information</h2>
                <p className="mt-0.5 text-[10px] text-[#918aa9]">Keep your profile details up to date.</p>
              </div>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label htmlFor="full_name" className="mb-1.5 block text-[11px] font-medium text-[#d9d5ea]">
                  Full name
                </label>
                <input
                  id="full_name"
                  type="text"
                  name="full_name"
                  value={form.full_name}
                  onChange={handleChange}
                  placeholder="Your full name"
                  className="h-10 w-full rounded-[9px] border border-[#3b345d] bg-[#191532] px-3 text-[12px] text-[#f3f1ff] outline-none placeholder:text-[#79738f] focus:border-[#7661ec] focus:ring-2 focus:ring-[#7661ec]/20"
                />
              </div>

              <div>
                <label htmlFor="business_name" className="mb-1.5 block text-[11px] font-medium text-[#d9d5ea]">
                  Business name
                </label>
                <div className="relative">
                  <Building2 aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-[#827c99]" />
                  <input
                    id="business_name"
                    type="text"
                    name="business_name"
                    value={form.business_name}
                    onChange={handleChange}
                    placeholder="Your company name"
                    className="h-10 w-full rounded-[9px] border border-[#3b345d] bg-[#191532] pl-9 pr-3 text-[12px] text-[#f3f1ff] outline-none placeholder:text-[#79738f] focus:border-[#7661ec] focus:ring-2 focus:ring-[#7661ec]/20"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="industry" className="mb-1.5 block text-[11px] font-medium text-[#d9d5ea]">
                    Industry
                  </label>
                  <div className="relative">
                    <Briefcase aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-[#827c99]" />
                    <input
                      id="industry"
                      type="text"
                      name="industry"
                      value={form.industry}
                      onChange={handleChange}
                      placeholder="e.g. IT Services"
                      className="h-10 w-full rounded-[9px] border border-[#3b345d] bg-[#191532] pl-9 pr-3 text-[12px] text-[#f3f1ff] outline-none placeholder:text-[#79738f] focus:border-[#7661ec] focus:ring-2 focus:ring-[#7661ec]/20"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="target_city" className="mb-1.5 block text-[11px] font-medium text-[#d9d5ea]">
                    Target city
                  </label>
                  <div className="relative">
                    <MapPin aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-[#827c99]" />
                    <input
                      id="target_city"
                      type="text"
                      name="target_city"
                      value={form.target_city}
                      onChange={handleChange}
                      placeholder="e.g. Lahore"
                      className="h-10 w-full rounded-[9px] border border-[#3b345d] bg-[#191532] pl-9 pr-3 text-[12px] text-[#f3f1ff] outline-none placeholder:text-[#79738f] focus:border-[#7661ec] focus:ring-2 focus:ring-[#7661ec]/20"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-[9px] bg-gradient-to-r from-[#6845f4] to-[#8055ff] px-4 text-[11px] font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {saving ? 'Saving…' : 'Save changes'}
              </button>
            </form>
          </section>

          <div className="space-y-3">
            <section className="rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] p-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:p-5">
              <div className="mb-4 flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#392d73]/60 text-[#b8aaff]">
                  <Mail className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-[14px] font-semibold text-[#f0efff]">Gmail account</h2>
                  <p className="mt-0.5 text-[10px] text-[#918aa9]">Connect Gmail for outreach drafts.</p>
                </div>
              </div>

              {user.gmail_bound_email ? (
                <div className="rounded-[12px] border border-emerald-400/20 bg-emerald-400/[0.07] p-3">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-emerald-200">Gmail connected</p>
                      <p className="mt-1 truncate text-[10px] text-emerald-100/70">{user.gmail_bound_email}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleGmailUnbind}
                    className="mt-3 inline-flex items-center gap-1.5 text-[10px] font-medium text-rose-300 transition hover:text-rose-200"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Unlink Gmail
                  </button>
                </div>
              ) : (
                <div className="rounded-[12px] border border-white/[0.08] bg-[#191532] p-3">
                  <div className="flex items-start gap-2.5">
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#827c99]" />
                    <div>
                      <p className="text-[11px] font-semibold text-[#e2dff4]">Gmail not connected</p>
                      <p className="mt-1 text-[10px] leading-relaxed text-[#918aa9]">
                        Link an account to open personalized email drafts.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleGmailBind}
                    disabled={gmailLoading}
                    className="mt-3 inline-flex h-9 items-center justify-center gap-2 rounded-[9px] border border-[#62558f] bg-[#302858] px-3 text-[10px] font-semibold text-[#e2dff4] transition hover:bg-[#3b3269] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {gmailLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Link Gmail
                  </button>
                </div>
              )}
            </section>

            <section className="rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] p-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:p-5">
              <h2 className="text-[14px] font-semibold text-[#f0efff]">Account information</h2>
              <dl className="mt-2 divide-y divide-white/[0.08] text-[11px]">
                <div className="flex items-start justify-between gap-3 py-2.5">
                  <dt className="text-[#aaa4c7]">Email</dt>
                  <dd className="max-w-[65%] truncate text-right font-medium text-[#e2dff4]">{user.email}</dd>
                </div>
                <div className="flex items-start justify-between gap-3 py-2.5">
                  <dt className="text-[#aaa4c7]">Role</dt>
                  <dd className="text-right font-medium capitalize text-[#e2dff4]">{user.role?.replace('_', ' ') || '—'}</dd>
                </div>
                <div className="flex items-start justify-between gap-3 py-2.5">
                  <dt className="text-[#aaa4c7]">Member since</dt>
                  <dd className="text-right font-medium text-[#e2dff4]">
                    {user.created_at ? new Date(user.created_at).toLocaleDateString() : '—'}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}

export default function ProfilePage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-[300px] items-center justify-center bg-[#0d0a1f]">
        <Loader2 className="h-6 w-6 animate-spin text-[#9d8aff]" />
      </div>
    }>
      <ProfilePageContent />
    </Suspense>
  );
}
