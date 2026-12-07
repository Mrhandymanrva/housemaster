import { useEffect, useMemo, useState } from 'react';
import { api, getToken } from '../lib/api.js';
import Icon from '../components/Icons.jsx';
import {
  BUCKETS, BUCKET_ORDER, STATUS_LABELS, countByBucket, isOpportunity,
} from '../../../field/app/hhcBuckets.js';

/*
 * Every Home Health Check the branch has done: where each one stands, what it
 * found, whether the homeowner got it and whether Mr. Handyman did.
 *
 * The walkthrough itself happens on the phone. This is where the office reads
 * the report, re-sends it, or sends the referral the inspector did not.
 */

const when = (iso) => (iso
  ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : '—');

const STATUS_PILL = { in_progress: 'amber', completed: 'steel', sent: 'green' };

const CHANNEL = {
  report: 'Report to homeowner',
  referral: 'Referral to Mr. Handyman',
  quote_request: 'Homeowner asked for a quote',
};

function Counts({ findings }) {
  const c = countByBucket(findings);
  return (
    <span style={{ display: 'inline-flex', gap: 10 }}>
      {BUCKET_ORDER.map((k) => (
        <span key={k} title={BUCKETS[k].label}
              style={{ color: c[k] ? BUCKETS[k].color : 'var(--text-3)', fontWeight: c[k] ? 650 : 400 }}>
          ● {c[k]}
        </span>
      ))}
    </span>
  );
}

async function openPdf(id) {
  const res = await fetch(`/api/home-checks/${id}/report.pdf`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The PDF did not open.');
  const url = URL.createObjectURL(await res.blob());
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function Detail({ id, onClose, onChanged }) {
  const [d, setD] = useState(null);
  const [html, setHtml] = useState('');
  const [err, setErr] = useState(null);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(null);

  const load = () => Promise.all([api(`/home-checks/${id}`), api(`/home-checks/${id}/report`)])
    .then(([x, r]) => { setD(x); setHtml(r?.html || ''); })
    .catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [id]);
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const act =async (key, fn, ok) => {
    setBusy(key); setErr(null); setNote(null);
    try {
      const out = await fn();
      if (out?.check) setD(out);
      if (out && out.ok === false) setErr(out.blockers?.[0] || 'That did not go.');
      else if (ok) setNote(ok);
      const r = await api(`/home-checks/${id}/report`).catch(() => null);
      if (r?.html) setHtml(r.html);
      onChanged();
    } catch (e) { setErr(e.message); }
    setBusy(null);
  };

  const c = d?.check;
  const repairs = (c?.findings || []).filter((f) => isOpportunity(f.bucket));

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label="Home Health Check" style={{ width: 860 }}>
        <div className="drawer-head">
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2>{c ? (c.customer_name || c.property_address || 'Homeowner') : 'Loading…'}</h2>
            {c && (
              <div className="sub">
                {[c.property_address, c.inspector_name && `Inspector: ${c.inspector_name}`,
                  c.order_number && `Order #${c.order_number}`].filter(Boolean).join(' · ')}
              </div>
            )}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>

        <div className="drawer-body">
          {err && <div className="banner" style={{ marginTop: 14 }}>{err}</div>}
          {note && <div className="note" style={{ marginTop: 14 }}>{note}</div>}
          {c && (
            <>
              <div className="section-label">Where it stands</div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className={`pill ${STATUS_PILL[c.status]}`}>{STATUS_LABELS[c.status]}</span>
                <Counts findings={c.findings} />
                <span className="sub">{c.customer_email || 'No email on file'}</span>
                {c.satisfaction && <span className="sub">Visit rated {c.satisfaction.rating}/5</span>}
              </div>

              {(c.deliveries || []).length > 0 && (
                <>
                  <div className="section-label">Sent</div>
                  <table className="data">
                    <tbody>
                      {[...c.deliveries].reverse().map((x) => (
                        <tr key={x.id} style={{ cursor: 'default' }}>
                          <td>{CHANNEL[x.channel] || x.channel}</td>
                          <td>{x.target}</td>
                          <td><span className={`pill ${x.status === 'sent' ? 'green' : 'red'}`}>{x.status}</span></td>
                          <td style={{ color: 'var(--text-2)' }}>{when(x.at)}</td>
                          <td style={{ color: 'var(--text-2)', fontSize: 13 }}>{x.status === 'sent' ? '' : x.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {d.quoteGaps?.length > 0 && (
                <>
                  <div className="section-label">Mr. Handyman</div>
                  <div className="note warn" role="status" style={{ marginBottom: 10 }}>
                    <b>The quote offer is not set up.</b>
                    {d.quoteGaps.map((g) => <div key={g} style={{ marginTop: 4 }}>{g}</div>)}
                  </div>
                </>
              )}

              {d.handyman.enabled && repairs.length > 0 && (
                <>
                  {!(d.quoteGaps?.length > 0) && <div className="section-label">Mr. Handyman</div>}
                  <div className="sub" style={{ marginBottom: 10 }}>
                    {c.referral_consent_at
                      ? `The homeowner agreed to be contacted (recorded ${when(c.referral_consent_at)}). `
                      : 'The homeowner has not agreed to be contacted yet — the inspector records that on the phone. '}
                    {repairs.filter((f) => f.refer !== false).length} of {repairs.length} repairs ticked to refer.
                    {(c.quote_requests || []).length > 0 && ` They asked for a quote from their report ${c.quote_requests.length} time${c.quote_requests.length === 1 ? '' : 's'}.`}
                  </div>
                  {d.referralBlockers?.length > 0 && (
                    <div className="note warn" style={{ marginBottom: 10 }}>{d.referralBlockers.join(' ')}</div>
                  )}
                </>
              )}

              <div className="section-label">The report, as the homeowner sees it</div>
              {html
                ? <iframe title="Report" srcDoc={html} sandbox="allow-same-origin allow-popups"
                          style={{ width: '100%', height: 720, border: '1px solid var(--line)', borderRadius: 10 }} />
                : <div className="empty">Nothing on the report yet.</div>}
            </>
          )}
        </div>

        {c && (
          <div className="drawer-foot" style={{ flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={!!busy || d.sendBlockers.length > 0}
                    title={d.sendBlockers.join(' ')}
                    onClick={() => act('send', () => api(`/home-checks/${id}/send`, { method: 'POST', body: { force: c.status === 'sent' } }),
                      'Report emailed.')}>
              {busy === 'send' ? <span className="spinner" /> : <Icon name="inbox" size={17} />}
              {c.status === 'sent' ? 'Send the report again' : 'Email the report'}
            </button>
            {d.handyman.enabled && repairs.length > 0 && (
              <button className="btn" disabled={!!busy || d.referralBlockers.length > 0}
                      title={d.referralBlockers.join(' ')}
                      onClick={() => act('ref', () => api(`/home-checks/${id}/referral/send`, { method: 'POST' }),
                        `Sent to ${d.handyman.name}.`)}>
                {busy === 'ref' ? <span className="spinner" /> : <Icon name="wrench" size={17} />}
                Send to {d.handyman.name}
              </button>
            )}
            <button className="btn" disabled={!c.findings?.length}
                    onClick={() => openPdf(id).catch((e) => setErr(e.message))}>
              <Icon name="doc" size={17} /> Open the PDF
            </button>
            {c.status === 'sent' && d.links.url && (
              <a className="btn ghost" href={d.links.url} target="_blank" rel="noreferrer">Homeowner's link</a>
            )}
            {d.sendBlockers.length > 0 && (
              <span className="sub" style={{ flexBasis: '100%' }}>{d.sendBlockers.join(' ')}</span>
            )}
          </div>
        )}
      </aside>
    </>
  );
}

export default function HealthChecks() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);

  const load = () => api(`/home-checks?limit=300${status ? `&status=${status}` : ''}`)
    .then((d) => setRows(d.checks || []))
    .catch((e) => { setErr(e.message); setRows([]); });
  useEffect(() => { load(); }, [status]);

  const totals = useMemo(() => {
    const all = rows || [];
    const sent = all.filter((r) => r.status === 'sent').length;
    const repairs = all.reduce((n, r) => n + (r.findings || []).filter((f) => isOpportunity(f.bucket)).length, 0);
    const referred = all.filter((r) => (r.deliveries || []).some((x) => x.channel !== 'report' && x.status === 'sent')).length;
    return { all: all.length, sent, repairs, referred };
  }, [rows]);

  if (!rows) return <div className="empty"><div className="spinner" style={{ margin: '0 auto 12px' }} />Loading…</div>;

  return (
    <div className="stack">
      {err && <div className="banner">{err}</div>}

      <div className="grid c3" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        {[['Walkthroughs', totals.all], ['Reports sent', totals.sent],
          ['Repairs found', totals.repairs], ['Sent to Mr. Handyman', totals.referred]].map(([label, n]) => (
          <div key={label} className="card"><div className="card-body">
            <div style={{ fontSize: 26, fontWeight: 650 }}>{n}</div>
            <div className="sub">{label}</div>
          </div></div>
        ))}
      </div>

      <div className="card">
        <div className="card-head" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div>
            <h2>Home Health Checks</h2>
            <div className="sub">Inspectors start these on the phone, from the Home Health Check tile.</div>
          </div>
          <select className="input" style={{ marginLeft: 'auto', width: 220 }} value={status}
                  onChange={(e) => setStatus(e.target.value)} aria-label="Show">
            <option value="">Every status</option>
            {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        {rows.length === 0 ? (
          <div className="empty">
            <h3>None yet</h3>
            <p>When an inspector runs a Home Health Check on their phone it shows up here.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr><th>Homeowner</th><th>Inspector</th><th>Status</th><th>Findings</th><th>Mr. Handyman</th><th>Started</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const refSent = (r.deliveries || []).some((x) => x.channel !== 'report' && x.status === 'sent');
                  const asked = (r.quote_requests || []).length;
                  return (
                    <tr key={r.id} onClick={() => setOpen(r.id)}>
                      <td>
                        {r.customer_name || 'Homeowner'}
                        <div style={{ fontSize: 12.5, color: 'var(--text-2)', fontWeight: 400 }}>{r.property_address}</div>
                      </td>
                      <td>{r.inspector_name || '—'}</td>
                      <td><span className={`pill ${STATUS_PILL[r.status]}`}>{STATUS_LABELS[r.status]}</span></td>
                      <td><Counts findings={r.findings} /></td>
                      <td>{refSent ? <span className="pill green">Sent</span>
                        : asked ? <span className="pill amber">Asked</span>
                        : r.referral_consent_at ? <span className="pill steel">Agreed</span> : '—'}</td>
                      <td style={{ color: 'var(--text-2)' }}>{when(r.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open && <Detail id={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}
