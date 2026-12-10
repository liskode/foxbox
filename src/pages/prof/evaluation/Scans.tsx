// Évaluation : copies scannées rendues aux élèves.
// 1. Un seul PDF par classe (tous les scans à la suite), découpé en copies de N pages.
// 2. Attribution en cliquant les élèves dans l'ordre des copies (aperçu de la prochaine copie à côté).
// 3. Validation : récapitulatif ; les élèves sans copie (et sans note) sont marqués absents.
// 4. Ensuite : voir, réattribuer, remplacer, supprimer une copie ; archive ZIP ; tout supprimer.
// Travail de groupe : une copie par équipe, recopiée à chaque membre.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { db, shortName, type Evaluation, type Result, type ScanCopy, type Student, type Team } from '../../../lib/db';
import { emptyResult, score, syncAllShares } from '../../../lib/grading';
import {
  FREE_LIMIT,
  archiveName,
  archiveZip,
  buildCopyPdf,
  deleteAllCopies,
  downloadCopy,
  mo,
  openPdf,
  pageImage,
  removeFiles,
  saveBlob,
  saveCopies,
  storageUsed,
  uploadCopy,
  zipName,
} from '../../../lib/copies';
import { ONLINE } from '../../../lib/supabase';
import { isDemo } from '../../../lib/demoMode';
import { syncNow } from '../../../lib/sync';
import { Avatar } from '../../../components/Avatar';
import { CopyViewer } from '../../../components/CopyViewer';
import { confirmBox } from '../../../components/Dialog';
import { Icon } from '../../../components/Icon';
import { toast } from '../../../components/Toast';
import { teamColor } from '../../../components/TeamsEditor';
import { useResults } from './shared';

type Unit = { key: string; label: string; team?: Team; color?: string; members: Student[] };

const fold = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const graded = (ev: Evaluation, r?: Result) => !!r && !r.absent && (!!score(ev, r) || !!r.appreciation?.trim());

export function ScansTab({ ev }: { ev: Evaluation }) {
  const groups = useLiveQuery(async () => (await db.groups.bulkGet(ev.groupIds)).filter((g) => !!g), [ev.groupIds.join()], []);
  const [gid, setGid] = useState(ev.groupIds[0]);
  const { list, results } = useResults(ev);
  const group = groups.find((g) => g!.id === gid);
  const mine = useMemo(() => list.filter((x) => x.groupId === gid).map((x) => x.student), [list, gid]);
  const units = useMemo(() => {
    const teams = ev.teams?.[gid]?.teams ?? [];
    const used = new Set<string>();
    const out: Unit[] = [];
    teams.forEach((t, i) => {
      const members = mine.filter((s) => t.studentIds.includes(s.id));
      members.forEach((m) => used.add(m.id));
      if (members.length) out.push({ key: t.id, label: t.name, team: t, color: teamColor(i), members });
    });
    out.sort((a, b) => a.label.localeCompare(b.label, 'fr', { numeric: true }));
    const solo = mine
      .filter((s) => !used.has(s.id))
      .sort((a, b) => fold(a.firstName).localeCompare(fold(b.firstName)) || fold(a.lastName).localeCompare(fold(b.lastName)))
      .map((s): Unit => ({ key: s.id, label: s.firstName, members: [s] }));
    return [...out, ...solo];
  }, [mine, ev.teams, gid]);

  const copies = ev.copies ?? {};
  const classCopies = mine.filter((s) => copies[s.id]);
  const offline = !ONLINE || isDemo();

  return (
    <div className="stack">
      {ev.groupIds.length > 1 && (
        <div className="row" style={{ gap: 8 }}>
          <span className="small muted">Classe :</span>
          {groups.map((g) => (
            <button key={g!.id} className={'chip cchip' + (g!.id === gid ? '' : ' off')} style={{ background: g!.color ?? 'var(--paper)' }} onClick={() => setGid(g!.id)}>
              {shortName(g!.name)}
            </button>
          ))}
        </div>
      )}
      {offline && <div className="notice">Les copies scannées sont disponibles seulement dans FoxBox en ligne (pas dans la démo).</div>}
      <Visibility ev={ev} gid={gid} />
      <Attribution key={gid} ev={ev} gid={gid} units={units} mine={mine} results={results} disabled={offline} />
      {classCopies.length > 0 && <Manage ev={ev} gid={gid} mine={mine} results={results} className={group ? shortName(group.name) : ''} />}
      <Storage ev={ev} />
    </div>
  );
}

// ---------------------------------------------------------------- Publication
function Visibility({ ev, gid }: { ev: Evaluation; gid: string }) {
  const on = !!ev.copiesVisible?.[gid];
  const n = Object.keys(ev.copies ?? {}).length;
  return (
    <label className="panel calm row" style={{ gap: 8, fontWeight: 700 }}>
      <input
        type="checkbox"
        checked={on}
        onChange={async (e) => {
          const next = { ...ev, copiesVisible: { ...(ev.copiesVisible ?? {}), [gid]: e.target.checked } };
          await db.evaluations.put(next);
          await syncAllShares(next);
          toast(e.target.checked ? 'Copies visibles par les élèves de cette classe' : 'Copies masquées aux élèves');
        }}
      />
      Copies visibles par les élèves de cette classe
      <span className="small muted" style={{ fontWeight: 400 }}>
        {on ? '(chaque élève voit uniquement sa copie, dans son onglet Évaluations)' : n ? '(non publiées : cochez quand vous voulez les rendre)' : ''}
      </span>
    </label>
  );
}

// ---------------------------------------------------------------- Découpage et attribution
function Attribution({
  ev,
  gid,
  units,
  mine,
  results,
  disabled,
}: {
  ev: Evaluation;
  gid: string;
  units: Unit[];
  mine: Student[];
  results: Map<string, Result>;
  disabled: boolean;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [fileName, setFileName] = useState('');
  const [ppc, setPpc] = useState(1);
  const [ignored, setIgnored] = useState<number[]>([]);
  const [picks, setPicks] = useState<string[]>([]);
  const [recap, setRecap] = useState(false);
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(false);
  const cache = useRef(new Map<number, string>());
  const [, setTick] = useState(0);

  const total = pdf?.numPages ?? 0;
  const active = useMemo(() => Array.from({ length: total }, (_, i) => i).filter((i) => !ignored.includes(i)), [total, ignored]);
  const chunks = useMemo(() => {
    const out: number[][] = [];
    for (let i = 0; i < active.length; i += Math.max(1, ppc)) out.push(active.slice(i, i + Math.max(1, ppc)));
    return out;
  }, [active, ppc]);
  const N = chunks.length;
  const next = chunks[picks.length];

  // Aperçus : prochaine copie, puis la suivante en avance
  useEffect(() => {
    if (!pdf) return;
    let stop = false;
    const want = [...(chunks[picks.length] ?? []), ...(chunks[picks.length + 1] ?? [])];
    (async () => {
      for (const i of want) {
        if (stop || cache.current.has(i)) continue;
        cache.current.set(i, await pageImage(pdf, i, 1000));
        if (!stop) setTick((t) => t + 1);
      }
    })();
    return () => {
      stop = true;
    };
  }, [pdf, chunks, picks.length]);
  useEffect(() => () => cache.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const load = async (f: File) => {
    setLoading(true);
    try {
      cache.current.forEach((u) => URL.revokeObjectURL(u));
      cache.current.clear();
      const doc = await openPdf(await f.arrayBuffer());
      setPdf(doc);
      setFileName(f.name);
      setPicks([]);
      setIgnored([]);
    } catch {
      toast('PDF illisible', { error: true });
    } finally {
      setLoading(false);
    }
  };

  const click = (u: Unit) => {
    if (picks.includes(u.key)) setPicks(picks.filter((k) => k !== u.key));
    else if (picks.length >= N) toast('Toutes les copies du scan sont déjà attribuées');
    else setPicks([...picks, u.key]);
  };

  // Récapitulatif
  const copies = ev.copies ?? {};
  const pickedIds = new Set(picks.flatMap((k) => units.find((u) => u.key === k)?.members.map((m) => m.id) ?? []));
  const noCopy = mine.filter((s) => !pickedIds.has(s.id) && !copies[s.id]);
  const willAbsent = noCopy.filter((s) => !graded(ev, results.get(s.id)) && !results.get(s.id)?.absent);
  const keptGraded = noCopy.filter((s) => graded(ev, results.get(s.id)));
  const alreadyAbsent = noCopy.filter((s) => results.get(s.id)?.absent);
  const replaced = mine.filter((s) => pickedIds.has(s.id) && copies[s.id]);
  const names = (ss: Student[]) => ss.map((s) => `${s.firstName} ${s.lastName}`).join(', ');

  const apply = async () => {
    setRecap(false);
    try {
      setBusy('Préparation…');
      await syncNow(); // l'évaluation doit exister en ligne avant d'y ranger des copies
      const fresh = (await db.evaluations.get(ev.id)) ?? ev;
      const out: Record<string, ScanCopy> = { ...(fresh.copies ?? {}) };
      const old: string[] = [];
      for (let i = 0; i < picks.length; i++) {
        const u = units.find((x) => x.key === picks[i]);
        if (!u) continue;
        setBusy(`Préparation et envoi des copies : ${i + 1} / ${picks.length}…`);
        const blob = await buildCopyPdf(pdf!, chunks[i]);
        for (const m of u.members) {
          const path = await uploadCopy(ev.id, m.id, blob);
          if (out[m.id]) old.push(out[m.id].path);
          out[m.id] = { path, pages: chunks[i].length, size: blob.size, at: Date.now(), ...(u.team ? { team: u.team.id } : {}) };
        }
      }
      setBusy('Enregistrement…');
      // Présents (avec une copie) : plus absents ; sans copie et sans note : absents. Les notes déjà saisies sont gardées.
      const now = Date.now();
      for (const s of mine) {
        const r = results.get(s.id);
        if (out[s.id]) {
          if (!r) await db.results.put({ ...emptyResult(fresh, s.id), updatedAt: now });
          else if (r.absent) await db.results.put({ ...r, absent: false, updatedAt: now });
        } else if (!graded(fresh, r) && !r?.absent) await db.results.put({ ...(r ?? emptyResult(fresh, s.id)), absent: true, updatedAt: now });
      }
      await saveCopies(fresh, out);
      if (old.length) await removeFiles(old).catch(() => undefined);
      toast(`${picks.length} copie(s) enregistrée(s)${willAbsent.length ? `, ${willAbsent.length} élève(s) marqué(s) absent(s)` : ''}`);
      setPdf(null);
      setPicks([]);
      setIgnored([]);
    } catch (e) {
      toast(`Copies non enregistrées : ${(e as Error).message}`, { error: true });
    } finally {
      setBusy('');
    }
  };

  const hasCopies = mine.some((s) => copies[s.id]);
  return (
    <div className="panel stack">
      <h3 className="panel-title" style={{ margin: 0 }}>
        <Icon name="file" size={16} /> {hasCopies ? 'Ajouter des copies depuis un nouveau scan' : 'Déposer le scan des copies'}
      </h3>
      <div className="row" style={{ gap: 16, alignItems: 'end' }}>
        <label className="field">
          PDF du scanner (toutes les copies de la classe à la suite)
          <input type="file" accept="application/pdf,.pdf" disabled={disabled || !!busy} onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
        </label>
        <label className="field">
          Pages par copie
          <input type="number" min={1} max={20} value={ppc} style={{ width: 80 }} disabled={!!busy} onChange={(e) => (setPpc(Math.max(1, Number(e.target.value) || 1)), setPicks([]))} />
        </label>
      </div>
      {loading && <span className="muted">Lecture du PDF…</span>}
      {pdf && (
        <>
          <div className="row small" style={{ gap: 8 }}>
            <span>
              <b>{fileName}</b> : {total} page(s){ignored.length ? `, dont ${ignored.length} ignorée(s)` : ''} → <b>{N} copie(s)</b> de {ppc} page(s)
            </span>
            {ignored.length > 0 && (
              <button className="btn ghost small" onClick={() => (setIgnored([]), setPicks([]))}>
                Rétablir les pages ignorées
              </button>
            )}
          </div>
          {active.length % ppc !== 0 && (
            <div className="notice">
              Attention : {active.length} page(s) ne font pas un nombre entier de copies de {ppc} page(s). La dernière copie n'aura que {active.length % ppc} page(s).
              Vérifiez le nombre de pages par copie ou ignorez les pages en trop.
            </div>
          )}
          <div className="scan-layout">
            <div className="stack" style={{ gap: 8 }}>
              <div className="spread">
                <span className="small muted">Cliquez les élèves dans l'ordre des copies. Recliquer retire l'élève.</span>
                <button className="btn ghost small" onClick={() => (setPicks([]), setIgnored([]))} disabled={!picks.length && !ignored.length}>
                  Tout recommencer
                </button>
              </div>
              <div className="scan-grid">
                {units.map((u) => {
                  const n = picks.indexOf(u.key) + 1;
                  const had = u.members.some((m) => copies[m.id]);
                  const abs = u.members.every((m) => results.get(m.id)?.absent);
                  return (
                    <button key={u.key} className={'scan-face' + (n ? ' on' : '')} onClick={() => click(u)} title={u.members.map((m) => `${m.firstName} ${m.lastName}`).join(', ')}>
                      {n > 0 && <span className="scan-num">{n}</span>}
                      {u.team ? (
                        <span className="scan-team" style={{ borderColor: u.color }}>
                          {u.members.slice(0, 4).map((m) => (
                            <Avatar key={m.id} student={m} size={34} />
                          ))}
                        </span>
                      ) : (
                        <Avatar student={u.members[0]} size={64} />
                      )}
                      <b className="small">{u.label}</b>
                      {u.team && <span className="small muted">{u.members.map((m) => m.firstName).join(', ')}</span>}
                      {had && <span className="tag ok small">a une copie</span>}
                      {!had && abs && <span className="tag small">absent</span>}
                    </button>
                  );
                })}
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn primary" disabled={!picks.length || !!busy} onClick={() => setRecap(true)}>
                  Valider l'attribution…
                </button>
                {busy && <span className="muted">{busy}</span>}
              </div>
            </div>
            <div className="stack scan-preview" style={{ gap: 8 }}>
              <div className="spread">
                <b>{next ? `Copie ${picks.length + 1} / ${N}` : `Les ${N} copies sont attribuées`}</b>
                {next && (
                  <button className="btn small" onClick={() => setIgnored([...ignored, next[0]].sort((a, b) => a - b))}>
                    Ignorer cette page
                  </button>
                )}
              </div>
              {next?.map((i, k) => (
                <div key={i} className="stack" style={{ gap: 4 }}>
                  <span className="small muted">
                    Page {i + 1} du scan{next.length > 1 ? ` (page ${k + 1} de la copie)` : ''}
                  </span>
                  {cache.current.get(i) ? (
                    <img src={cache.current.get(i)} alt={`Page ${i + 1}`} style={{ width: '100%', border: '1px solid var(--muted-line)', background: '#fff' }} />
                  ) : (
                    <div className="muted" style={{ height: 300 }}>
                      Aperçu…
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
      {recap && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(29,29,27,0.35)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '8vh' }} onClick={() => setRecap(false)}>
          <div className="panel pop stack" style={{ width: 'min(600px, 94vw)', gap: 12, maxHeight: '84vh', overflow: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <b style={{ fontSize: '1.1rem' }}>Récapitulatif</b>
            <div>
              <b>{picks.length}</b> copie(s) attribuée(s) sur {N} dans le scan.
            </div>
            {picks.length !== N && (
              <div className="notice">
                Le scan contient {N} copie(s) mais vous avez cliqué {picks.length} {units.some((u) => u.team) ? 'élève(s) ou équipe(s)' : 'élève(s)'} : {N - picks.length === 1 ? `la copie ${N} ne sera attribuée à personne.` : `les copies ${picks.length + 1} à ${N} ne seront attribuées à personne.`}
              </div>
            )}
            <div>
              <b>Seront marqués absents ({willAbsent.length}) :</b> {willAbsent.length ? names(willAbsent) : 'personne'}
            </div>
            {alreadyAbsent.length > 0 && <div className="small muted">Déjà absents : {names(alreadyAbsent)}</div>}
            {keptGraded.length > 0 && (
              <div className="tag bad" style={{ display: 'block', whiteSpace: 'normal' }}>
                Sans copie mais déjà notés (leur note est gardée, ils ne sont pas marqués absents) : {names(keptGraded)}
              </div>
            )}
            {replaced.length > 0 && <div className="tag warn" style={{ display: 'block', whiteSpace: 'normal' }}>Copie précédente remplacée pour : {names(replaced)}</div>}
            <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setRecap(false)}>
                Retour
              </button>
              <button className="btn primary" onClick={apply}>
                Valider
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Corrections après validation
function Manage({ ev, gid, mine, results, className }: { ev: Evaluation; gid: string; mine: Student[]; results: Map<string, Result>; className: string }) {
  const [view, setView] = useState<Student | null>(null);
  const [busy, setBusy] = useState('');
  const group = useLiveQuery(() => db.groups.get(gid), [gid]);
  const copies = ev.copies ?? {};
  const withCopy = mine.filter((s) => copies[s.id]).sort((a, b) => fold(a.firstName).localeCompare(fold(b.firstName)));
  const without = mine.filter((s) => !copies[s.id]).sort((a, b) => fold(a.firstName).localeCompare(fold(b.firstName)));
  const teamName = (id?: string) => (id ? ev.teams?.[gid]?.teams.find((t) => t.id === id)?.name : undefined);

  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(label);
    try {
      await f();
    } catch (e) {
      toast(`Échec : ${(e as Error).message}`, { error: true });
    } finally {
      setBusy('');
    }
  };
  const fresh = async () => (await db.evaluations.get(ev.id)) ?? ev;
  // Un élève qui reçoit une copie est présent
  const present = async (e: Evaluation, id: string) => {
    const r = results.get(id);
    if (!r) await db.results.put({ ...emptyResult(e, id), updatedAt: Date.now() });
    else if (r.absent) await db.results.put({ ...r, absent: false, updatedAt: Date.now() });
  };

  const reassign = (from: Student, toId: string) =>
    run('Réattribution…', async () => {
      const e = await fresh();
      const c = e.copies![from.id];
      const path = await uploadCopy(e.id, toId, await downloadCopy(c.path));
      const out = { ...e.copies };
      delete out[from.id];
      out[toId] = { ...c, path, team: undefined, at: Date.now() };
      await present(e, toId);
      await saveCopies(e, out);
      await removeFiles([c.path]).catch(() => undefined);
      toast('Copie réattribuée');
    });

  const replace = (s: Student, f: File) =>
    run('Envoi…', async () => {
      const pdf = await openPdf(await f.arrayBuffer());
      const blob = await buildCopyPdf(pdf, Array.from({ length: pdf.numPages }, (_, i) => i));
      const e = await fresh();
      const old = e.copies?.[s.id]?.path;
      const path = await uploadCopy(e.id, s.id, blob);
      await present(e, s.id);
      await saveCopies(e, { ...(e.copies ?? {}), [s.id]: { path, pages: pdf.numPages, size: blob.size, at: Date.now() } });
      if (old) await removeFiles([old]).catch(() => undefined);
      toast(old ? 'Copie remplacée' : 'Copie ajoutée');
    });

  const remove = async (s: Student) => {
    if (!(await confirmBox(`Supprimer la copie de ${s.firstName} ${s.lastName} ? (Sa note et son statut ne changent pas.)`, 'Supprimer'))) return;
    run('Suppression…', async () => {
      const e = await fresh();
      const c = e.copies?.[s.id];
      if (!c) return;
      await removeFiles([c.path]);
      const out = { ...e.copies };
      delete out[s.id];
      await saveCopies(e, out);
      toast('Copie supprimée');
    });
  };

  const FileBtn = ({ s, label }: { s: Student; label: string }) => (
    <label className="btn ghost small" style={{ cursor: 'pointer' }}>
      {label}
      <input type="file" accept="application/pdf,.pdf" hidden onChange={(e) => e.target.files?.[0] && replace(s, e.target.files[0])} />
    </label>
  );

  return (
    <div className="panel stack">
      <div className="spread">
        <h3 className="panel-title" style={{ margin: 0 }}>
          Copies de la {className} : {withCopy.length} / {mine.length}
        </h3>
        {busy && <span className="muted">{busy}</span>}
      </div>
      <table className="list">
        <tbody>
          {withCopy.map((s) => {
            const c = copies[s.id];
            return (
              <tr key={s.id}>
                <td>
                  <span className="row" style={{ gap: 8 }}>
                    <Avatar student={s} size={28} /> {s.firstName} {s.lastName}
                  </span>
                </td>
                <td className="small muted">
                  {c.pages} p. · {mo(c.size)}
                  {teamName(c.team) ? ` · copie de l'équipe ${teamName(c.team)}` : ''}
                </td>
                <td style={{ textAlign: 'right' }}>
                  <span className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                    <button className="btn small" onClick={() => setView(s)}>
                      Voir
                    </button>
                    <select
                      value=""
                      disabled={!!busy || !without.length}
                      onChange={(e) => e.target.value && reassign(s, e.target.value)}
                      title="Donner cette copie à un élève qui n'en a pas"
                      style={{ maxWidth: 150 }}
                    >
                      <option value="">Réattribuer à…</option>
                      {without.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.firstName} {o.lastName}
                        </option>
                      ))}
                    </select>
                    <FileBtn s={s} label="Remplacer" />
                    <button className="btn ghost small" disabled={!!busy} onClick={() => remove(s)} title="Supprimer cette copie">
                      <Icon name="trash" size={15} />
                    </button>
                  </span>
                </td>
              </tr>
            );
          })}
          {without.map((s) => (
            <tr key={s.id} style={{ opacity: 0.75 }}>
              <td>
                <span className="row" style={{ gap: 8 }}>
                  <Avatar student={s} size={28} /> {s.firstName} {s.lastName}
                </span>
              </td>
              <td className="small muted">{results.get(s.id)?.absent ? 'absent' : 'pas de copie'}</td>
              <td style={{ textAlign: 'right' }}>
                <FileBtn s={s} label="Ajouter un PDF" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {view && copies[view.id] && (
        <CopyViewer path={copies[view.id].path} title={`${view.firstName} ${view.lastName} — ${ev.name}`} fileName={archiveName(ev, view, group)} onClose={() => setView(null)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Archive, suppression, place occupée
function Storage({ ev }: { ev: Evaluation }) {
  const [used, setUsed] = useState<{ total: number; copies: number } | null>(null);
  const [busy, setBusy] = useState('');
  const n = Object.keys(ev.copies ?? {}).length;
  const size = Object.values(ev.copies ?? {}).reduce((a, c) => a + c.size, 0);
  useEffect(() => {
    storageUsed().then(setUsed);
  }, [n]);
  const archive = async () => {
    setBusy('Archive en préparation…');
    try {
      saveBlob(await archiveZip([ev], (d, t) => setBusy(`Archive : ${d} / ${t}…`)), zipName(ev));
    } catch (e) {
      toast(`Archive impossible : ${(e as Error).message}`, { error: true });
    } finally {
      setBusy('');
    }
  };
  const removeAll = async () => {
    if (!(await confirmBox(`Supprimer définitivement les ${n} copies scannées de « ${ev.name} » (toutes classes) ?\n\nPensez à télécharger l'archive avant : la suppression ne peut pas être annulée. Les notes ne changent pas.`, 'Tout supprimer')))
      return;
    setBusy('Suppression…');
    try {
      await deleteAllCopies(ev);
      toast('Copies supprimées');
    } catch (e) {
      toast(`Échec : ${(e as Error).message}`, { error: true });
    } finally {
      setBusy('');
    }
  };
  const ratio = used ? used.total / FREE_LIMIT : 0;
  return (
    <div className="panel calm stack" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 8 }}>
        <span className="small">
          Copies de cette évaluation : <b>{n}</b> ({mo(size)})
          {used && (
            <>
              {' '}
              · Espace en ligne utilisé : <b>{mo(used.total)}</b> sur 1 Go (offre gratuite), dont {mo(used.copies)} de copies
            </>
          )}
        </span>
        {ratio > 0.8 && <span className="tag bad">espace presque plein</span>}
      </div>
      {n > 0 && (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn" disabled={!!busy} onClick={archive}>
            <Icon name="download" size={16} /> Télécharger l'archive (ZIP)
          </button>
          <button className="btn ghost" disabled={!!busy} onClick={removeAll}>
            <Icon name="trash" size={16} /> Supprimer toutes les copies de cette évaluation
          </button>
          {busy && <span className="muted">{busy}</span>}
        </div>
      )}
      <span className="small muted">
        Fichiers nommés « année_classe_NOM Prénom_date_évaluation.pdf ». Suppression automatique en fin d'année scolaire (date réglable dans Réglages › Copies scannées).
      </span>
    </div>
  );
}
