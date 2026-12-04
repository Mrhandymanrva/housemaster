import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import Icon from '../components/Icons.jsx';
import { atLeast } from '../lib/roles.js';

/*
 * Home Health Check setup: what the report says about you, where referrals
 * go, and the checklist inspectors walk.
 *
 * Editing the checklist changes walkthroughs started from now on. One already
 * under way keeps the list it started with, so a report never changes under a
 * homeowner who already has it. Items are switched off rather than deleted
 * for the same reason.
 */

const ZONES = [['interior', 'Interior'], ['exterior', 'Exterior']];
const BLANK = { zone: 'interior', section: '', customer_label: '', prompt: '', suggested_repair: '', safety_sensitive: false };

function Switch({ on, onChange, label, disabled }) {
  return (
    <button type="button" className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} disabled={disabled}
            role="switch" aria-checked={!!on} aria-label={label}><i /></button>
  );
}

function Settings({ canEdit }) {
  const [s, setS] = useState(null);
  const [email, setEmail] = useState(null);
  const [draft, setDraft] = useState({});
  const [err, setErr] = useState(null);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/home-checks/admin/settings')
      .then((d) => { setS(d.settings || {}); setEmail(d.email || null); })
      .catch((e) => { setErr(e.message); setS({}); });
  }, []);

  if (!s) return <div className="empty"><div className="spinner" style={{ margin: '0 auto 12px' }} />Loading…</div>;

  const v = (k) => (k in draft ? draft[k] : (s[k] ?? ''));
  const set = (k) => (e) => setDraft({ ...draft, [k]: e.target.value });
  const dirty = Object.keys(draft).length > 0;

  const save = async () => {
    setBusy(true); setErr(null); setNote(null);
    try {
      const d = await api('/home-checks/admin/settings', { method: 'PUT', body: draft });
      setS(d.settings); setEmail(d.email); setDraft({}); setNote('Saved.');
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const input = (k, label, help, props = {}) => (
    <div className="field">
      <label htmlFor={`hhc-${k}`}>{label}</label>
      <input id={`hhc-${k}`} className="input" value={v(k)} onChange={set(k)} disabled={!canEdit} {...props} />
      {help && <div className="help">{help}</div>}
    </div>
  );

  return (
    <div className="card">
      <div className="card-head"><div>
        <h2>The report</h2>
        <div className="sub">What homeowners see, and where Mr. Handyman referrals go.</div>
      </div></div>
      <div className="card-body">
        {err && <div className="banner" style={{ marginBottom: 14 }}>{err}</div>}
        {note && <div className="note" style={{ marginBottom: 14 }}>{note}</div>}
        {email && !email.configured && <div className="note warn" style={{ marginBottom: 14 }}>{email.detail}</div>}
        {email?.configured && <div className="note" style={{ marginBottom: 14 }}>Email is working: {email.detail}</div>}

        <div className="grid c2">
          {input('company_name', 'Company name', 'Heads every report and email.')}
          {input('company_phone', 'Company phone')}
          {input('public_url', 'Address of this app',
            'Homeowners open their report at this address, e.g. https://ops.yourdomain.com. Without it the email carries the PDF but no link.',
            { placeholder: 'https://' })}
          {input('email_from', 'Send reports from',
            'Like "HouseMaster Richmond <reports@yourdomain.com>". Your email provider has to allow sending as it.')}
          {input('email_reply_to', 'Replies go to', 'Optional. Where a homeowner\'s reply lands.', { type: 'email' })}
        </div>

        <div className="section-label">Mr. Handyman referrals</div>
        <div className="setting">
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 550 }}>Offer repairs to Mr. Handyman</div>
            <div className="sub">Inspectors can send repairs, with the homeowner's say-so, and homeowners can ask for a quote from their report.</div>
          </div>
          <Switch on={Boolean(v('handyman_enabled'))} disabled={!canEdit} label="Offer repairs to Mr. Handyman"
                  onChange={(on) => setDraft({ ...draft, handyman_enabled: on })} />
        </div>
        <div className="grid c3" style={{ marginTop: 14 }}>
          {input('handyman_name', 'Name on the report')}
          {input('handyman_email', 'Referrals go to', 'The Mr. Handyman office inbox.', { type: 'email' })}
          {input('handyman_phone', 'Their phone', 'Shown to homeowners.')}
        </div>
      </div>
      {canEdit && (
        <div className="card-foot">
          <button className="btn primary" disabled={!dirty || busy} onClick={save}>
            {busy ? <span className="spinner" /> : <Icon name="check" size={17} />} Save
          </button>
          {dirty && <button className="btn ghost" onClick={() => setDraft({})}>Undo changes</button>}
        </div>
      )}
    </div>
  );
}

function ItemForm({ item, onSave, onCancel, busy }) {
  const [d, setD] = useState({ ...BLANK, ...item });
  const set = (k) => (e) => setD({ ...d, [k]: e.target.value });
  return (
    <div className="card-body" style={{ background: 'var(--surface-2)' }}>
      <div className="grid c3">
        <div className="field">
          <label>Zone</label>
          <select className="input" value={d.zone} onChange={set('zone')}>
            {ZONES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Section</label>
          <input className="input" value={d.section} onChange={set('section')} placeholder="e.g. Kitchen & Baths" />
        </div>
        <div className="field">
          <label>Order</label>
          <input className="input" type="number" value={d.sort ?? ''} onChange={set('sort')} placeholder="last" />
        </div>
      </div>
      <div className="field">
        <label>What the homeowner reads</label>
        <input className="input" value={d.customer_label} onChange={set('customer_label')} placeholder="e.g. Smoke & CO alarms" />
      </div>
      <div className="field">
        <label>What the inspector reads</label>
        <textarea className="input" rows={2} value={d.prompt} onChange={set('prompt')}
                  placeholder="What to look at, and what counts as a problem." />
      </div>
      <div className="field">
        <label>The usual fix</label>
        <textarea className="input" rows={2} value={d.suggested_repair || ''} onChange={set('suggested_repair')}
                  placeholder="Goes to Mr. Handyman with a referral. Never shown as a price." />
      </div>
      <div className="setting" style={{ borderBottom: 'none' }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 550 }}>Safety item</div>
          <div className="sub">Reminds the inspector to mark it Urgent if anything is questionable.</div>
        </div>
        <Switch on={d.safety_sensitive} label="Safety item" onChange={(on) => setD({ ...d, safety_sensitive: on })} />
      </div>
      <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
        <button className="btn primary" disabled={busy} onClick={() => onSave(d)}>
          {busy ? <span className="spinner" /> : <Icon name="check" size={17} />} {item?.id ? 'Save item' : 'Add item'}
        </button>
        <button className="btn ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function Checklist({ canEdit }) {
  const [items, setItems] = useState(null);
  const [err, setErr] = useState(null);
  const [editing, setEditing] = useState(null);  // item id, or 'new'
  const [busy, setBusy] = useState(false);

  const load = () => api('/home-checks/admin/checklist')
    .then((d) => setItems(d.items || []))
    .catch((e) => { setErr(e.message); setItems([]); });
  useEffect(() => { load(); }, []);

  const save = async (d) => {
    setBusy(true); setErr(null);
    try {
      const body = { zone: d.zone, section: d.section, customer_label: d.customer_label, prompt: d.prompt,
        suggested_repair: d.suggested_repair, safety_sensitive: d.safety_sensitive, sort: d.sort };
      if (d.id) await api(`/home-checks/admin/checklist/${encodeURIComponent(d.id)}`, { method: 'PATCH', body });
      else await api('/home-checks/admin/checklist', { method: 'POST', body });
      setEditing(null);
      await load();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const toggle = async (item) => {
    setErr(null);
    try {
      await api(`/home-checks/admin/checklist/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { active: !item.active } });
      await load();
    } catch (e) { setErr(e.message); }
  };

  if (!items) return <div className="empty"><div className="spinner" style={{ margin: '0 auto 12px' }} />Loading…</div>;
  const live = items.filter((i) => i.active).length;

  return (
    <div className="card">
      <div className="card-head" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div>
          <h2>The checklist</h2>
          <div className="sub">
            {live} item{live === 1 ? '' : 's'} on the walkthrough
            {items.length > live ? ` · ${items.length - live} switched off` : ''}.
            Changes apply to walkthroughs started from now on.
          </div>
        </div>
        {canEdit && editing !== 'new' && (
          <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => setEditing('new')}>
            <Icon name="plus" size={17} /> Add an item
          </button>
        )}
      </div>
      {err && <div className="card-body"><div className="banner">{err}</div></div>}
      {editing === 'new' && <ItemForm busy={busy} onSave={save} onCancel={() => setEditing(null)} />}

      {ZONES.map(([zone, label]) => {
        const mine = items.filter((i) => i.zone === zone);
        if (!mine.length) return null;
        return (
          <div key={zone} className="table-wrap">
            <table className="data">
              <thead>
                <tr><th style={{ width: 70 }}>Order</th><th>{label}</th><th style={{ width: 190 }}>Section</th><th style={{ width: 190 }}></th></tr>
              </thead>
              <tbody>
                {mine.map((i) => (editing === i.id ? (
                  <tr key={i.id} style={{ cursor: 'default' }}>
                    <td colSpan={4} style={{ padding: 0 }}>
                      <ItemForm item={i} busy={busy} onSave={save} onCancel={() => setEditing(null)} />
                    </td>
                  </tr>
                ) : (
                  <tr key={i.id} style={{ cursor: 'default', opacity: i.active ? 1 : 0.5 }}>
                    <td style={{ color: 'var(--text-3)', fontWeight: 400 }}>{i.sort}</td>
                    <td>
                      {i.customer_label}
                      {i.safety_sensitive && <span className="pill amber" style={{ marginLeft: 8 }}>Safety</span>}
                      <div style={{ fontSize: 12.5, color: 'var(--text-2)', fontWeight: 400 }}>{i.prompt}</div>
                    </td>
                    <td>{i.section}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {canEdit && (
                        <>
                          <button className="btn sm" onClick={() => setEditing(i.id)}>Edit</button>{' '}
                          <button className="btn sm" onClick={() => toggle(i)}>{i.active ? 'Switch off' : 'Switch on'}</button>
                        </>
                      )}
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

export default function HealthCheckSetup({ user }) {
  const canEdit = atLeast(user.role, 'admin');
  return (
    <div className="stack">
      {!canEdit && <div className="note">You can see this setup; an admin can change it.</div>}
      <Settings canEdit={canEdit} />
      <Checklist canEdit={canEdit} />
    </div>
  );
}
