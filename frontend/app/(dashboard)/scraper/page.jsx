'use client';
import { useCallback, useEffect, useState } from 'react';
import { leadsAPI } from '../../../lib/api';
import { ArrowLeft, ArrowRight, Download, Loader2, Plus, RefreshCw, Search, X } from 'lucide-react';
import toast from 'react-hot-toast';

const STAGES = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'interested', label: 'Interested' },
  { key: 'converted', label: 'Converted' },
  { key: 'rejected', label: 'Rejected' },
];

const EMPTY_FORM = {
  business_name: '',
  city: '',
  address: '',
  website: '',
  owner_email: '',
  hr_email: '',
  owner_phone: '',
  hr_phone: '',
  ai_summary: '',
  pipeline_stage: 'new',
};

function getLeadStage(lead) {
  const stage = String(lead.pipeline_stage || lead.pipeline_status || 'new').toLowerCase();
  return STAGES.some(item => item.key === stage) ? stage : 'new';
}

function getLeadRole(lead) {
  return lead.predicted_role
    || (lead.owner_email || lead.owner_phone ? 'Owner' : lead.hr_email || lead.hr_phone ? 'HR' : 'Lead');
}

function getLeadsFromResponse(response) {
  const payload = response?.data;
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.leads)) return payload.leads;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.leads)) return payload.data.leads;
  return [];
}

export default function ScraperPage() {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [hideDuplicates, setHideDuplicates] = useState(true);
  const [newLeadOpen, setNewLeadOpen] = useState(false);
  const [newLead, setNewLead] = useState(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  const [deduplicating, setDeduplicating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [busyStages, setBusyStages] = useState({});
  const [selectedLead, setSelectedLead] = useState(null);
  const [tagDraft, setTagDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  const loadLeads = useCallback(async () => {
    setLoadError('');
    try {
      const params = {
        search: search.trim() || undefined,
        stage: stageFilter || undefined,
        hideDuplicates: hideDuplicates ? 'true' : undefined,
      };
      const response = await leadsAPI.list(params);
      setLeads(getLeadsFromResponse(response));
    } catch (error) {
      const message = error.response?.data?.message || 'Failed to load leads.';
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [hideDuplicates, search, stageFilter]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      setLoadError('');
      try {
        const params = {
          search: search.trim() || undefined,
          stage: stageFilter || undefined,
          hideDuplicates: hideDuplicates ? 'true' : undefined,
        };
        const response = await leadsAPI.list(params);
        if (active) setLeads(getLeadsFromResponse(response));
      } catch (error) {
        if (active) {
          const message = error.response?.data?.message || 'Failed to load leads.';
          setLoadError(message);
          toast.error(message);
        }
      } finally {
        if (active) setLoading(false);
      }
    }, search ? 250 : 0);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [hideDuplicates, search, stageFilter]);

  const handleStageChange = async (lead, stage) => {
    const id = String(lead.id);
    const previousStage = getLeadStage(lead);
    if (previousStage === stage || busyStages[id]) return;

    setBusyStages(current => ({ ...current, [id]: true }));
    setLeads(current => current.map(item => (
      String(item.id) === id ? { ...item, pipeline_stage: stage, pipeline_status: stage } : item
    )));
    try {
      const response = await leadsAPI.updateStage(id, stage);
      setLeads(current => current.map(item => (
        String(item.id) === id ? { ...item, ...response.data.data } : item
      )).filter(item => !stageFilter || getLeadStage(item) === stageFilter));
    } catch (error) {
      setLeads(current => current.map(item => (
        String(item.id) === id ? { ...item, pipeline_stage: previousStage, pipeline_status: previousStage } : item
      )));
      toast.error(error.response?.data?.message || 'Failed to save the stage change.');
    } finally {
      setBusyStages(current => {
        const updated = { ...current };
        delete updated[id];
        return updated;
      });
    }
  };

  const handleCreateLead = async event => {
    event.preventDefault();
    setCreating(true);
    try {
      await leadsAPI.create(newLead);
      toast.success('Lead created.');
      setNewLead(EMPTY_FORM);
      setNewLeadOpen(false);
      await loadLeads();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to create lead.');
    } finally {
      setCreating(false);
    }
  };

  const handleDeduplicate = async () => {
    setDeduplicating(true);
    try {
      const response = await leadsAPI.deduplicate();
      const { mergedCount, remainingCount } = response.data.data;
      toast.success(`Merged ${mergedCount} duplicate${mergedCount === 1 ? '' : 's'} · ${remainingCount} leads remaining.`);
      await loadLeads();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to deduplicate leads.');
    } finally {
      setDeduplicating(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const params = {
        search: search.trim() || undefined,
        stage: stageFilter || undefined,
        hideDuplicates: hideDuplicates ? 'true' : undefined,
      };
      const response = await leadsAPI.export(params);
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'leads.csv';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success('CSV export downloaded.');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to export leads.');
    } finally {
      setExporting(false);
    }
  };

  const openLeadDetails = lead => {
    setSelectedLead(lead);
    setTagDraft((lead.tags || []).join(', '));
    setNotesDraft(lead.notes || '');
  };

  const handleSaveMeta = async event => {
    event.preventDefault();
    if (!selectedLead) return;
    setSavingMeta(true);
    try {
      const tags = tagDraft.split(',').map(tag => tag.trim()).filter(Boolean);
      const response = await leadsAPI.updateMeta(selectedLead.id, { tags, notes: notesDraft });
      const updatedLead = { ...selectedLead, ...response.data.data };
      setSelectedLead(updatedLead);
      setLeads(current => current.map(lead => (
        String(lead.id) === String(updatedLead.id) ? updatedLead : lead
      )));
      toast.success('Lead details saved.');
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to save lead details.');
    } finally {
      setSavingMeta(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-62px)] bg-[#0d0a1f] text-[#f3f1ff]">
      <main className="mx-auto max-w-[1600px] px-4 pb-8 pt-6 sm:px-6 sm:pt-7">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[25px] font-bold leading-tight tracking-[-0.35px] text-[#f2f0ff] sm:text-[27px]">
            Lead Pipeline
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDeduplicate}
              disabled={deduplicating}
              className="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-[#62558f] bg-[#211b40] px-3 text-[10px] font-semibold text-[#e2dff4] transition hover:bg-[#302858] disabled:opacity-60"
            >
              {deduplicating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Deduplicate Leads
            </button>
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting}
              className="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-[#62558f] bg-[#211b40] px-3 text-[10px] font-semibold text-[#e2dff4] transition hover:bg-[#302858] disabled:opacity-60"
            >
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => setNewLeadOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[9px] bg-gradient-to-r from-[#6845f4] to-[#8055ff] px-3 text-[10px] font-semibold text-white transition hover:brightness-110"
            >
              <Plus className="h-3.5 w-3.5" />
              New lead
            </button>
          </div>
        </header>

        <section aria-label="Lead filters" className="mb-4 flex flex-wrap items-center gap-2 rounded-[13px] border border-white/[0.08] bg-[#19162a] p-3">
          <label className="relative min-w-[220px] flex-1">
            <Search aria-hidden="true" className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#827c99]" />
            <input
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search business, city, address or email"
              className="h-9 w-full rounded-[9px] border border-[#3b345d] bg-[#141126] pl-9 pr-3 text-[11px] text-[#f3f1ff] outline-none placeholder:text-[#79738f] focus:border-[#7661ec]"
            />
          </label>
          <select
            value={stageFilter}
            onChange={event => setStageFilter(event.target.value)}
            aria-label="Filter by stage"
            className="h-9 rounded-[9px] border border-[#3b345d] bg-[#141126] px-3 text-[11px] text-[#e2dff4] outline-none focus:border-[#7661ec]"
          >
            <option value="">All stages</option>
            {STAGES.map(stage => <option key={stage.key} value={stage.key}>{stage.label}</option>)}
          </select>
          <label className="flex h-9 items-center gap-2 rounded-[9px] border border-[#3b345d] bg-[#141126] px-3 text-[10px] text-[#c4bfdc]">
            <input
              type="checkbox"
              checked={hideDuplicates}
              onChange={event => setHideDuplicates(event.target.checked)}
              className="accent-[#8055ff]"
            />
            Hide duplicates
          </label>
        </section>

        {loadError && (
          <p role="alert" className="mb-3 rounded-md border border-rose-300/20 bg-rose-300/10 px-3 py-2 text-[10px] text-rose-200">
            {loadError}
          </p>
        )}

        {loading ? (
          <div className="flex min-h-[320px] items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-[#9d8aff]" />
          </div>
        ) : (
          <section aria-label="Lead pipeline stages" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {STAGES.map(stage => {
              const stageLeads = leads.filter(lead => getLeadStage(lead) === stage.key);
              return (
                <section
                  key={stage.key}
                  aria-label={`${stage.label}: ${stageLeads.length} leads`}
                  className="min-h-[300px] rounded-[17px] border border-white/[0.08] bg-gradient-to-br from-[#1b192c] to-[#19162a] p-3 shadow-[0_8px_24px_rgba(0,0,0,0.08)]"
                >
                  <div className="mb-3 flex items-center justify-between px-0.5">
                    <h2 className="text-[13px] font-semibold text-[#f0efff]">{stage.label}</h2>
                    <span className="min-w-[24px] rounded-full bg-[#29385e] px-2 py-1 text-center text-[10px] font-bold text-[#bdd0ff]">
                      {stageLeads.length}
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {stageLeads.map(lead => {
                      const currentIndex = STAGES.findIndex(item => item.key === stage.key);
                      const isBusy = Boolean(busyStages[String(lead.id)]);
                      const confidence = lead.confidence == null ? null : `${Math.round(Number(lead.confidence) * 100)}%`;
                      return (
                        <article
                          key={lead.id}
                          className="rounded-[13px] border border-[#403767] bg-[#251e4b] p-3 shadow-[0_5px_16px_rgba(0,0,0,0.12)]"
                        >
                          <button
                            type="button"
                            onClick={() => openLeadDetails(lead)}
                            className="block w-full text-left"
                          >
                            <h3 className="truncate text-[12px] font-semibold leading-5 text-[#f0efff]">
                              {lead.business_name || 'Unnamed lead'}
                            </h3>
                            <p className="mt-0.5 truncate text-[11px] leading-4 text-[#aaa4c7]">
                              {lead.city || lead.address || 'Location unavailable'} · {getLeadRole(lead)}
                              {confidence ? ` · ${confidence}` : ''}
                            </p>
                            {lead.tags?.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {lead.tags.slice(0, 3).map(tag => (
                                  <span key={tag} className="rounded-full bg-[#344d80] px-2 py-1 text-[9px] leading-none text-[#c5d5ff]">{tag}</span>
                                ))}
                              </div>
                            )}
                          </button>
                          <label className="mt-2 block">
                            <span className="sr-only">Stage for {lead.business_name}</span>
                            <select
                              value={getLeadStage(lead)}
                              onChange={event => handleStageChange(lead, event.target.value)}
                              disabled={isBusy}
                              className="h-8 w-full rounded-[8px] border border-[#514776] bg-[#211b40] px-2 text-[10px] text-[#e2dff4] outline-none disabled:opacity-60"
                            >
                              {STAGES.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
                            </select>
                          </label>
                          <div className="mt-2 flex gap-2">
                            <button
                              type="button"
                              aria-label={`Move ${lead.business_name} to previous stage`}
                              onClick={() => handleStageChange(lead, STAGES[currentIndex - 1].key)}
                              disabled={isBusy || currentIndex === 0}
                              className="inline-flex h-9 w-10 shrink-0 items-center justify-center rounded-[9px] border border-[#62558f] bg-[#302858] text-[#d4cff3] transition hover:bg-[#3b3269] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowLeft className="h-4 w-4" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleStageChange(lead, STAGES[currentIndex + 1].key)}
                              disabled={isBusy || currentIndex === STAGES.length - 1}
                              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[9px] border border-[#62558f] bg-[#302858] text-[10px] font-medium text-[#e2dff4] transition hover:bg-[#3b3269] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              Move <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                    {stageLeads.length === 0 && (
                      <p className="rounded-[11px] border border-dashed border-white/[0.1] px-3 py-5 text-center text-[10px] text-[#827c99]">
                        No leads in this stage
                      </p>
                    )}
                  </div>
                </section>
              );
            })}
          </section>
        )}
      </main>

      {newLeadOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-lead-title"
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-[17px] border border-white/[0.1] bg-[#1b192c] p-5 text-[#f3f1ff] shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 id="new-lead-title" className="text-sm font-bold text-[#f2f0ff]">Add a lead</h2>
                <p className="mt-1 text-[10px] text-[#aaa4c7]">Save a manual lead to your pipeline.</p>
              </div>
              <button type="button" onClick={() => setNewLeadOpen(false)} aria-label="Close" className="rounded-md p-1 text-[#aaa4c7] hover:bg-white/[0.08] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateLead} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="sm:col-span-2">
                <span className="mb-1 block text-[10px] font-semibold text-[#d9d5ea]">Business name *</span>
                <input required maxLength={300} value={newLead.business_name} onChange={event => setNewLead({ ...newLead, business_name: event.target.value })} className="h-9 w-full rounded-md border border-[#3b345d] bg-[#191532] px-3 text-xs outline-none focus:border-[#7661ec]" />
              </label>
              {[
                ['city', 'City'],
                ['website', 'Website'],
                ['address', 'Address'],
                ['owner_email', 'Owner email'],
                ['hr_email', 'HR email'],
                ['owner_phone', 'Owner phone'],
                ['hr_phone', 'HR phone'],
              ].map(([field, label]) => (
                <label key={field}>
                  <span className="mb-1 block text-[10px] font-semibold text-[#d9d5ea]">{label}</span>
                  <input value={newLead[field]} onChange={event => setNewLead({ ...newLead, [field]: event.target.value })} className="h-9 w-full rounded-md border border-[#3b345d] bg-[#191532] px-3 text-xs outline-none focus:border-[#7661ec]" />
                </label>
              ))}
              <label>
                <span className="mb-1 block text-[10px] font-semibold text-[#d9d5ea]">Stage</span>
                <select value={newLead.pipeline_stage} onChange={event => setNewLead({ ...newLead, pipeline_stage: event.target.value })} className="h-9 w-full rounded-md border border-[#3b345d] bg-[#191532] px-3 text-xs outline-none focus:border-[#7661ec]">
                  {STAGES.map(stage => <option key={stage.key} value={stage.key}>{stage.label}</option>)}
                </select>
              </label>
              <label className="sm:col-span-2">
                <span className="mb-1 block text-[10px] font-semibold text-[#d9d5ea]">AI summary</span>
                <textarea rows={2} value={newLead.ai_summary} onChange={event => setNewLead({ ...newLead, ai_summary: event.target.value })} className="w-full rounded-md border border-[#3b345d] bg-[#191532] px-3 py-2 text-xs outline-none focus:border-[#7661ec]" />
              </label>
              <div className="flex justify-end gap-2 sm:col-span-2">
                <button type="button" onClick={() => setNewLeadOpen(false)} className="h-9 rounded-md border border-[#514776] px-4 text-[10px] text-[#d9d5ea]">Cancel</button>
                <button type="submit" disabled={creating} className="inline-flex h-9 items-center gap-2 rounded-md bg-gradient-to-r from-[#6845f4] to-[#8055ff] px-4 text-[10px] font-semibold disabled:opacity-60">
                  {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Create lead
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {selectedLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="lead-details-title"
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[17px] border border-white/[0.1] bg-[#1b192c] p-5 text-[#f3f1ff] shadow-2xl"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id="lead-details-title" className="truncate text-sm font-bold text-[#f2f0ff]">{selectedLead.business_name}</h2>
                <p className="mt-1 text-[10px] text-[#aaa4c7]">{selectedLead.city || selectedLead.address || 'Location unavailable'}</p>
              </div>
              <button type="button" onClick={() => setSelectedLead(null)} aria-label="Close lead details" className="rounded-md p-1 text-[#aaa4c7] hover:bg-white/[0.08] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mb-4 grid grid-cols-1 gap-2 rounded-[11px] border border-white/[0.08] bg-[#151228] p-3 text-[10px] text-[#c4bfdc] sm:grid-cols-2">
              <p><strong className="text-[#e7e3ff]">Role:</strong> {getLeadRole(selectedLead)}</p>
              <p><strong className="text-[#e7e3ff]">Stage:</strong> {STAGES.find(stage => stage.key === getLeadStage(selectedLead))?.label}</p>
              <p><strong className="text-[#e7e3ff]">Owner email:</strong> {selectedLead.owner_email || '—'}</p>
              <p><strong className="text-[#e7e3ff]">HR email:</strong> {selectedLead.hr_email || '—'}</p>
              <p><strong className="text-[#e7e3ff]">Owner phone:</strong> {selectedLead.owner_phone || '—'}</p>
              <p><strong className="text-[#e7e3ff]">HR phone:</strong> {selectedLead.hr_phone || '—'}</p>
              <p className="sm:col-span-2"><strong className="text-[#e7e3ff]">Website:</strong> {selectedLead.website ? <a href={selectedLead.website} target="_blank" rel="noreferrer" className="text-[#b8aaff] hover:underline">{selectedLead.website}</a> : '—'}</p>
              <p className="sm:col-span-2"><strong className="text-[#e7e3ff]">AI summary:</strong> {selectedLead.ai_summary || '—'}</p>
            </div>
            <form onSubmit={handleSaveMeta} className="space-y-3">
              <label className="block">
                <span className="mb-1 block text-[10px] font-semibold text-[#d9d5ea]">Tags <span className="font-normal text-[#827c99]">(comma-separated)</span></span>
                <input value={tagDraft} onChange={event => setTagDraft(event.target.value)} placeholder="priority, follow-up" className="h-9 w-full rounded-md border border-[#3b345d] bg-[#191532] px-3 text-xs outline-none focus:border-[#7661ec]" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[10px] font-semibold text-[#d9d5ea]">Notes</span>
                <textarea rows={4} maxLength={10000} value={notesDraft} onChange={event => setNotesDraft(event.target.value)} className="w-full rounded-md border border-[#3b345d] bg-[#191532] px-3 py-2 text-xs outline-none focus:border-[#7661ec]" />
              </label>
              <div className="flex justify-end">
                <button type="submit" disabled={savingMeta} className="inline-flex h-9 items-center gap-2 rounded-md bg-gradient-to-r from-[#6845f4] to-[#8055ff] px-4 text-[10px] font-semibold disabled:opacity-60">
                  {savingMeta && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save details
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
