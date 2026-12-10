// Copies scannées : réglage de conservation (Réglages), place occupée, archive de toutes les copies,
// et rappel avant la suppression automatique de fin d'année (page Évaluations).
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { useAuth } from '../lib/auth';
import { frDate } from '../lib/dates';
import { DEFAULT_KEEP, FREE_LIMIT, archiveZip, expiringCopies, keepUntil, mo, saveBlob, storageUsed } from '../lib/copies';
import { Icon } from './Icon';
import { toast } from './Toast';

async function archiveAll(evs: import('../lib/db').Evaluation[], setBusy: (s: string) => void) {
  setBusy('Archive en préparation…');
  try {
    saveBlob(await archiveZip(evs, (d, t) => setBusy(`Archive : ${d} / ${t}…`)), `Copies scannées ${new Date().toISOString().slice(0, 10)}.zip`);
  } catch (e) {
    toast(`Archive impossible : ${(e as Error).message}`, { error: true });
  } finally {
    setBusy('');
  }
}

export function CopiesSettings() {
  const { session } = useAuth();
  const me = session!.id;
  const keep = useLiveQuery(() => keepUntil(me), [me], DEFAULT_KEEP);
  const evs = useLiveQuery(async () => (await db.evaluations.toArray()).filter((e) => (e.ownerId ?? me) === me && Object.keys(e.copies ?? {}).length), [me], []);
  const [used, setUsed] = useState<{ total: number; copies: number } | null>(null);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    storageUsed().then(setUsed);
  }, [evs.length]);
  const n = evs.reduce((a, e) => a + Object.keys(e.copies ?? {}).length, 0);
  const [mm, dd] = keep.split('-');
  return (
    <div className="panel stack" style={{ gap: 8 }}>
      <h3 className="panel-title">
        <Icon name="file" size={16} /> Copies scannées
      </h3>
      <span className="small">
        {n} copie(s) dans {evs.length} évaluation(s).
        {used && (
          <>
            {' '}
            Espace en ligne utilisé : <b>{mo(used.total)}</b> sur 1 Go (offre gratuite Supabase), dont {mo(used.copies)} de copies.
          </>
        )}
        {used && used.total > 0.8 * FREE_LIMIT && <span className="tag bad"> espace presque plein</span>}
      </span>
      <label className="row small" style={{ gap: 8 }}>
        Suppression automatique chaque année le
        <input
          type="number"
          min={1}
          max={31}
          value={Number(dd)}
          style={{ width: 60 }}
          onChange={(e) => db.teachers.update(me, { copiesKeepUntil: `${mm}-${String(Math.min(31, Math.max(1, Number(e.target.value) || 1))).padStart(2, '0')}` })}
        />
        <select value={mm} onChange={(e) => db.teachers.update(me, { copiesKeepUntil: `${e.target.value}-${dd}` })}>
          {['06', '07', '08', '09', '10'].map((m) => (
            <option key={m} value={m}>
              {new Date(2026, Number(m) - 1, 1).toLocaleDateString('fr-FR', { month: 'long' })}
            </option>
          ))}
        </select>
        <span className="muted">(copies de l'année scolaire écoulée ; un rappel apparaît un mois avant dans la page Évaluations)</span>
      </label>
      {n > 0 && (
        <span className="row" style={{ gap: 8 }}>
          <button className="btn" disabled={!!busy} onClick={() => archiveAll(evs, setBusy)}>
            <Icon name="download" size={16} /> Archiver toutes les copies (ZIP)
          </button>
          {busy && <span className="muted">{busy}</span>}
        </span>
      )}
    </div>
  );
}

// Rappel (page Évaluations) : copies bientôt supprimées automatiquement, avec l'archive à télécharger
export function CopiesExpiryNotice() {
  const { session } = useAuth();
  const me = session!.id;
  const list = useLiveQuery(() => expiringCopies(me, 30), [me], []);
  const [busy, setBusy] = useState('');
  if (!list.length) return null;
  const first = list.map((x) => x.expiry).sort()[0];
  return (
    <div className="notice row" style={{ gap: 8 }}>
      <span>
        Les copies scannées de {list.length} évaluation(s) seront supprimées automatiquement le <b>{frDate(first)}</b>. Téléchargez l'archive pour les garder.
      </span>
      <button className="btn small" disabled={!!busy} onClick={() => archiveAll(list.map((x) => x.ev), setBusy)}>
        <Icon name="download" size={15} /> Télécharger l'archive
      </button>
      {busy && <span className="small muted">{busy}</span>}
    </div>
  );
}
