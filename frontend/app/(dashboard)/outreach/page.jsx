'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { authAPI, scrapingAPI, subscriptionAPI } from '../../../lib/api';
import { Loader2, Mail, Phone, X } from 'lucide-react';

const DEMO_LEAD = {
  id: 'outreach-demo-lead',
  business_name: 'Smile Dental Care',
  city: 'Islamabad',
  website: 'https://smile.pk',
  owner_name: 'Dr. Khan',
  owner_email: 'dr.khan@smile.pk',
  owner_phone: '+92 300 1234567',
  owner_email_score: 0.94,
  role_classification: 'Owner',
  pipeline_status: 'new',
  industry: 'dental clinic',
  outreach_services: 'braces and implants',
  service_summary: 'Family dental clinic offering braces and implants.',
};

const DEMO_JOB = { keyword: 'Dental clinics', location: 'Islamabad' };

const templates = {
  introduction: {
    label: 'Introduction – Web Services',
    subject: lead => `Helping ${lead.business_name || 'your business'} get more patients`,
    message: lead => `Hello ${lead.owner_name || lead.contact_person || 'there'},\n\nI noticed ${lead.business_name || 'your business'}${lead.outreach_services ? ` offers ${lead.outreach_services}` : lead.industry ? ` is a ${lead.industry}` : ''}${lead.city ? ` in ${lead.city}` : ''}. We help clinics grow with effective web services.\n\nWould you be open to a short conversation?`,
  },
  followUp: {
    label: 'Follow-up',
    subject: lead => `Following up with ${lead.business_name || 'you'}`,
    message: lead => `Hello ${lead.owner_name || lead.contact_person || 'there'},\n\nI wanted to follow up and see if you had a chance to review my previous message. I would be happy to discuss how we can help ${lead.business_name || 'your business'}.\n\nBest regards`,
  },
};

function getLeadEmail(lead) {
  return lead.owner_email || lead.hr_email || '';
}

function getLeadPhone(lead) {
  return lead.owner_phone || lead.hr_phone || lead.google_phone || '';
}

function getLeadRole(lead) {
  if (lead.owner_email || lead.owner_phone) return 'Owner';
  if (lead.hr_email || lead.hr_phone) return 'HR';
  return lead.role_classification || 'Contact';
}

export default function OutreachPage() {
  const [user, setUser] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [leadRecords, setLeadRecords] = useState([]);
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [templateKey, setTemplateKey] = useState('introduction');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [demoPreview, setDemoPreview] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    let active = true;

    const loadOutreachData = async () => {
      const [userResult, subscriptionResult, jobsResult] = await Promise.allSettled([
        authAPI.getMe(),
        subscriptionAPI.getStatus(),
        scrapingAPI.listJobs({ limit: 20 }),
      ]);

      if (!active) return;

      const errors = [];
      if (userResult.status === 'fulfilled') {
        setUser(userResult.value.data.user);
      } else {
        errors.push('account information');
      }
      if (subscriptionResult.status === 'fulfilled') {
        setSubscription(subscriptionResult.value.data.subscription);
      } else {
        errors.push('subscription information');
      }

      if (jobsResult.status === 'rejected') {
        errors.push('scraping jobs');
      } else {
        const latestCompletedJob = jobsResult.value.data.data.jobs.find(job => job.status === 'completed');
        if (latestCompletedJob) {
          try {
            const results = await scrapingAPI.getJobResults(latestCompletedJob.id, { page: 1, limit: 20 });
            if (!active) return;
            const records = results.data.data.leads.map(lead => ({ lead, job: latestCompletedJob }));
            setLeadRecords(records);
            setSelectedLeadId(records[0] ? String(records[0].lead.id) : '');
            setDemoPreview(records.length === 0);
          } catch {
            errors.push('lead details');
          }
        } else {
          setDemoPreview(true);
        }
      }

      if (!active) return;
      if (errors.length) {
        setLoadError(`Some ${errors.join(', ')} could not be loaded.`);
      }
      setLoading(false);
    };

    loadOutreachData();
    return () => { active = false; };
  }, []);

  const selectedRecord = useMemo(
    () => leadRecords.find(record => String(record.lead.id) === selectedLeadId) || null,
    [leadRecords, selectedLeadId]
  );
  const lead = selectedRecord?.lead || (demoPreview ? DEMO_LEAD : null);
  const job = selectedRecord?.job || (demoPreview ? DEMO_JOB : null);
  const plan = subscription?.subscription_tier
    ? `${subscription.subscription_tier[0].toUpperCase()}${subscription.subscription_tier.slice(1)}`
    : 'Free';
  const quota = Number(subscription?.scraping_quota) || 0;
  const used = Number(subscription?.scraping_used) || 0;
  const remaining = Math.max(quota - used, 0);
  const email = lead ? getLeadEmail(lead) : '';
  const phone = lead ? getLeadPhone(lead) : '';
  const role = lead ? getLeadRole(lead) : '';
  const score = lead ? (lead.owner_email_score ?? lead.hr_email_score) : null;
  const confidenceValue = score == null ? null : Math.round(Number(score) * 100);
  const stage = lead?.pipeline_status
    ? `${lead.pipeline_status[0].toUpperCase()}${lead.pipeline_status.slice(1)}`
    : 'New';
  const address = lead?.city || lead?.address || job?.location || '';
  const summary = lead?.service_summary || lead?.business_summary || '';

  useEffect(() => {
    if (!lead) return;
    const selectedTemplate = templates[templateKey];
    setSubject(selectedTemplate.subject(lead));
    setMessage(selectedTemplate.message(lead));
  }, [lead, templateKey]);

  const openGmailDraft = () => {
    if (!lead || !email || !user?.gmail_bound_email) {
      setActionNotice('Connect Gmail and select a lead with an email address before composing.');
      return;
    }

    const query = new URLSearchParams({
      view: 'cm',
      fs: '1',
      to: email,
      su: subject,
      body: message,
    });
    window.open(`https://mail.google.com/mail/?${query.toString()}`, '_blank', 'noopener,noreferrer');
    setActionNotice('A Gmail draft was opened. Review it in Gmail before sending.');
  };

  const quotaLabel = subscription
    ? `${plan} Plan · ${remaining.toLocaleString()} scrapes left`
    : 'Plan unavailable';

  const activity = demoPreview
    ? [
      'Lead extracted from Google Maps',
      'Role classified as Owner',
      'Follow-up suggested for Friday',
    ]
    : [
      `Lead extracted from ${job?.keyword || 'scraping job'}${job?.location ? ` · ${job.location}` : ''}`,
      `Role classified as ${role}`,
      'Follow-up recommended',
    ];

  return (
    <div className="min-h-[calc(100vh-62px)] bg-[#0d0a1f] text-[#f3f1ff]">
      <main className="mx-auto max-w-[1600px] px-4 pb-8 pt-6 sm:px-6 sm:pt-7">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[25px] font-bold leading-tight tracking-[-0.35px] text-[#f2f0ff] sm:text-[27px]">
            Outreach
          </h1>
          <span className="rounded-full border border-[#7664d2]/50 bg-[#392d73]/60 px-3.5 py-1.5 text-[10px] font-semibold text-[#d2ccff]">
            {loading && !subscription ? 'Loading plan…' : quotaLabel}
          </span>
        </header>

        {loadError && (
          <p role="status" className="mb-3 rounded-md border border-amber-300/20 bg-amber-300/10 px-3 py-2 text-[10px] text-amber-200">
            {loadError}
          </p>
        )}

        <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-[0.86fr_1.1fr]">
          <section className="min-h-[514px] rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] p-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:p-5">
            {loading ? (
              <div className="flex h-full min-h-[470px] items-center justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-[#9d8aff]" />
              </div>
            ) : !lead ? (
              <div className="flex h-full min-h-[470px] flex-col items-center justify-center text-center">
                <p className="text-sm font-semibold text-[#f0efff]">No leads ready for outreach</p>
                <p className="mt-1 max-w-[260px] text-[10px] text-[#aaa4c7]">
                  Complete a scraping job first. Its latest leads will appear here.
                </p>
                <Link href="/scraping" className="mt-3 text-[10px] font-semibold text-[#b8aaff] hover:underline">
                  Go to Lead Scraping
                </Link>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
                    Selected lead
                  </p>
                  {demoPreview ? (
                    <span className="rounded-full border border-[#7664d2]/40 bg-[#392d73]/40 px-2 py-0.5 text-[8px] font-semibold text-[#c5bcff]">
                      Demo preview
                    </span>
                  ) : leadRecords.length > 1 ? (
                    <label>
                      <span className="sr-only">Choose a lead</span>
                      <select
                        value={selectedLeadId}
                        onChange={event => {
                          setSelectedLeadId(event.target.value);
                          setActionNotice('');
                        }}
                        className="h-7 max-w-[180px] rounded-md border border-[#3b345d] bg-[#191532] px-2 text-[9px] text-[#e2dff4] outline-none focus:border-[#7661ec]"
                      >
                        {leadRecords.map(record => (
                          <option key={record.lead.id} value={String(record.lead.id)}>
                            {record.lead.business_name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </div>

                <h2 className="mt-2 truncate text-[21px] font-bold leading-tight tracking-[-0.2px] text-[#f0efff]">
                  {lead.business_name}
                </h2>
                <p className="mt-1 truncate text-[12px] text-[#aaa4c7]">
                  {address}{lead.website ? ` · ${lead.website.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}` : ''}
                </p>

                <div className="mt-2 flex flex-wrap gap-1">
                  <span className="rounded-full bg-[#1d4849] px-2.5 py-1 text-[10px] font-semibold text-[#8de0cd]">
                    {role}{confidenceValue === null ? '' : ` · ${confidenceValue}%`}
                  </span>
                </div>

                {confidenceValue !== null && (
                  <div
                    role="progressbar"
                    aria-label="Role confidence"
                    aria-valuenow={confidenceValue}
                    aria-valuemin="0"
                    aria-valuemax="100"
                    className="mt-2.5 h-[9px] overflow-hidden rounded-full bg-white/[0.08]"
                  >
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#714eff] to-[#50e4d3]"
                      style={{ width: `${Math.min(Math.max(confidenceValue, 0), 100)}%` }}
                    />
                  </div>
                )}

                {summary && (
                  <p className="mt-2.5 text-[12px] leading-[1.45] text-[#d5d1e5]">{summary}</p>
                )}

                <dl className="mt-3 divide-y divide-white/[0.08] text-[11px]">
                  <div className="grid grid-cols-[125px_1fr] gap-2 py-2.5">
                    <dt className="font-semibold text-[#aaa4c7]">Email</dt>
                    <dd className="truncate text-[#e2dff4]">{email || 'Not available'}</dd>
                  </div>
                  <div className="grid grid-cols-[125px_1fr] gap-2 py-2.5">
                    <dt className="font-semibold text-[#aaa4c7]">Phone</dt>
                    <dd className="text-[#e2dff4]">{phone || 'Not available'}</dd>
                  </div>
                  <div className="grid grid-cols-[125px_1fr] gap-2 py-2.5">
                    <dt className="font-semibold text-[#aaa4c7]">Stage</dt>
                    <dd className="text-[#e2dff4]">{stage}</dd>
                  </div>
                </dl>

                <div className="mt-1 border-t border-white/[0.08] pt-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">Activity</p>
                  <ul className="mt-2 space-y-2.5 text-[11px] text-[#e2dff4]">
                    {activity.map(item => (
                      <li key={item} className="flex min-h-[42px] items-center rounded-[12px] border border-[#403767] bg-[#251e4b] px-3">
                        <span className="mr-1.5 text-[#c9c1ff]">•</span>
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )}
          </section>

          <div className="space-y-3">
            <section className="rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] p-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:p-5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
                Send email (via your Gmail)
              </p>

              <div className="mt-2.5">
                <label htmlFor="outreach-template" className="mb-1.5 block text-[12px] font-medium text-[#d9d5ea]">Template</label>
                <select
                  id="outreach-template"
                  value={templateKey}
                  onChange={event => setTemplateKey(event.target.value)}
                  disabled={!lead}
                  className="h-[41px] w-full rounded-[10px] border border-[#3b345d] bg-[#191532] px-3 text-[12px] text-[#e9e6f5] outline-none focus:border-[#7661ec] disabled:opacity-50"
                >
                  {Object.entries(templates).map(([key, item]) => (
                    <option key={key} value={key}>{item.label}</option>
                  ))}
                </select>
              </div>

              <div className="mt-2.5">
                <label htmlFor="outreach-subject" className="mb-1.5 block text-[12px] font-medium text-[#d9d5ea]">Subject</label>
                <input
                  id="outreach-subject"
                  value={subject}
                  onChange={event => setSubject(event.target.value)}
                  disabled={!lead}
                  placeholder="Email subject"
                  className="h-[41px] w-full rounded-[10px] border border-[#3b345d] bg-[#191532] px-3 text-[12px] text-[#f3f1ff] outline-none placeholder:text-[#79738f] focus:border-[#7661ec] disabled:opacity-50"
                />
              </div>

              <div className="mt-2.5">
                <label htmlFor="outreach-message" className="mb-1.5 block text-[12px] font-medium text-[#d9d5ea]">Message</label>
                <textarea
                  id="outreach-message"
                  value={message}
                  onChange={event => setMessage(event.target.value)}
                  disabled={!lead}
                  rows={4}
                  placeholder="Write your email..."
                  className="min-h-[112px] w-full resize-y rounded-[10px] border border-[#3b345d] bg-[#191532] px-3 py-2.5 text-[12px] leading-[1.45] text-[#f3f1ff] outline-none placeholder:text-[#79738f] focus:border-[#7661ec] disabled:opacity-50"
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={openGmailDraft}
                  disabled={!lead || !email || !user?.gmail_bound_email}
                  title={!user?.gmail_bound_email
                    ? 'Connect Gmail in Profile & Billing first'
                    : 'Opens an editable Gmail draft; it does not send automatically'}
                  className="inline-flex h-[41px] items-center justify-center gap-1.5 rounded-[9px] bg-gradient-to-r from-[#6845f4] to-[#8055ff] px-4 text-[11px] font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Mail className="h-3.5 w-3.5" />
                  Open Gmail draft
                </button>
                {!user?.gmail_bound_email && (
                  <Link href="/profile" className="text-[10px] font-medium text-[#b8aaff] hover:underline">
                    Connect Gmail
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => setActionNotice('Follow-up scheduling is not connected yet. No reminder was created.')}
                  disabled={!lead}
                  className="inline-flex h-[41px] items-center justify-center rounded-[9px] border border-[#5d528b] bg-[#26213f] px-3.5 text-[11px] font-medium text-[#d3cfff] transition hover:bg-[#312958] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Schedule follow-up
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(true)}
                  disabled={!lead}
                  className="inline-flex h-[41px] items-center justify-center rounded-[9px] border border-[#5d528b] bg-[#26213f] px-3.5 text-[11px] font-medium text-[#d3cfff] transition hover:bg-[#312958] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Preview
                </button>
              </div>

              {actionNotice && (
                <p role="status" className="mt-2.5 rounded-md border border-[#62558f]/50 bg-[#251e4b] px-3 py-2 text-[10px] text-[#d3cfff]">
                  {actionNotice}
                </p>
              )}
            </section>

            <section className="flex min-h-[116px] flex-wrap items-center justify-between gap-3 rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] px-4 py-4 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:px-5">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a19abf]">
                  Call contact
                </p>
                <p className="mt-1 truncate text-[25px] font-bold leading-tight tracking-[-0.4px] text-[#f0efff] sm:text-[29px]">
                  {phone || 'Phone not available'}
                </p>
                <p className="mt-1 text-[10px] text-[#aaa4c7]">
                  Twilio WebRTC isn&apos;t connected; calls open your device dialer.
                </p>
              </div>
              {phone ? (
                <a
                  href={`tel:${phone.replace(/[^\d+]/g, '')}`}
                  className="inline-flex h-[41px] shrink-0 items-center gap-1.5 rounded-[9px] bg-[#22c995] px-4 text-[11px] font-semibold text-[#082c25] transition hover:bg-[#34d6a5]"
                >
                  <Phone className="h-3.5 w-3.5" />
                  Call now
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex h-[41px] shrink-0 items-center gap-1.5 rounded-[9px] bg-[#22c995] px-4 text-[11px] font-semibold text-[#082c25] opacity-50"
                >
                  <Phone className="h-3.5 w-3.5" />
                  Call now
                </button>
              )}
            </section>
          </div>
        </div>
      </main>

      {previewOpen && lead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#080616]/75 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="outreach-preview-title"
            className="w-full max-w-xl rounded-[17px] border border-white/[0.1] bg-[#1b192c] p-5 text-[#f3f1ff] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="outreach-preview-title" className="text-sm font-bold text-[#f2f0ff]">Email preview</h2>
                <p className="mt-1 text-[10px] text-[#aaa4c7]">To: {email || 'No email address available'}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                aria-label="Close email preview"
                className="rounded-md p-1 text-[#aaa4c7] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-4 border-b border-white/[0.08] pb-3 text-[11px] font-semibold text-[#e2dff4]">
              Subject: {subject || '—'}
            </p>
            <p className="whitespace-pre-wrap pt-3 text-[12px] leading-relaxed text-[#d5d1e5]">
              {message || 'No message content.'}
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
