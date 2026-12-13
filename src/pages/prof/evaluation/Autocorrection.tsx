// Évaluation : bilan des autocorrections d'une classe. Pour chaque élève : ressenti, note estimée face à la note du professeur,
// écart, commentaires et bilan, et ses messages au sujet de cette copie (échange dans « Copie par copie », messagerie dans Communication).
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, shortName, type Evaluation, type Group, type SelfCheck } from '../../../lib/db';
import { round1, score } from '../../../lib/grading';
import { evalUnread } from '../../../lib/messages';
import { useAuth } from '../../../lib/auth';
import { selfScore } from '../../../components/SelfCheck';
import { FEELINGS, FoxFace } from '../../../components/Faces';
import { Avatar } from '../../../components/Avatar';
import { Icon } from '../../../components/Icon';
import { useResults } from './shared';

const fr = (x: number) => String(round1(x)).replace('.', ',');
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function AutocorrectionTab({ ev }: { ev: Evaluation }) {
  const { session } = useAuth();
  const { list, results } = useResults(ev);
  const [, setParams] = useSearchParams();
  const groups = useLiveQuery(
    async () => ((await db.groups.bulkGet(ev.groupIds)).filter(Boolean) as Group[]).sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true })),
    [ev.groupIds.join()],
    [],
  );
  const [gid, setGid] = useState<string>('');
  const groupId = gid || groups[0]?.id || '';
  const checks = useLiveQuery(
    async () => new Map((await db.selfChecks.where('evaluationId').equals(ev.id).toArray()).map((c) => [c.studentId, c])),
    [ev.id],
    new Map<string, SelfCheck>(),
  );
  // Messages des élèves au sujet de cette copie (réponses à l'appréciation)
  const talk = useLiveQuery(
    async () => {
      const m = new Map<string, { n: number; last?: string; unread: number }>();
      const msgs = (await db.messages.toArray()).filter((x) => x.evaluationId === ev.id && x.authorId === x.studentId && !x.heardOf);
      for (const x of msgs.sort((a, b) => a.createdAt - b.createdAt)) {
        const cur = m.get(x.studentId) ?? { n: 0, unread: 0 };
        m.set(x.studentId, { ...cur, n: cur.n + 1, last: x.text || (x.attachments.length ? 'message vocal' : '') });
      }
      for (const [sid, v] of m) v.unread = await evalUnread(session!.id, ev.id, sid);
      return m;
    },
    [ev.id, session?.id],
    new Map(),
  );

  if (!ev.visibility.selfCheck)
    return <div className="notice">L'autocorrection n'est pas activée pour cette évaluation (Barème et réglages › Visible par les élèves › Autocorrection).</div>;

  const items = list.filter((x) => x.groupId === groupId && !x.former);
  const rows = items.map(({ student }) => {
    const r = results.get(student.id);
    const sc = checks.get(student.id);
    const mine = sc?.doneAt ? selfScore(ev.criteria, sc.levels) : null;
    const prof = r && !r.absent ? score(ev, r)?.note20 : undefined;
    const gap = mine && prof !== undefined ? round1(mine.note20 - prof) : null;
    return { student, r, sc, mine, prof, gap };
  });
  const done = rows.filter((x) => x.sc?.doneAt);
  const started = rows.filter((x) => x.sc && !x.sc.doneAt);
  const todo = rows.filter((x) => !x.sc && !x.r?.absent);
  const gaps = done.map((x) => x.gap).filter((g): g is number => g !== null);
  const over = gaps.filter((g) => g >= 2).length;
  const under = gaps.filter((g) => g <= -2).length;
  const close = gaps.length - over - under;
  const mSelf = avg(done.map((x) => x.mine?.note20).filter((n): n is number => n !== undefined));
  const mProf = avg(done.map((x) => x.prof).filter((n): n is number => n !== undefined));
  const returned = !!ev.returned?.[groupId];

  return (
    <div className="stack" style={{ gap: 16 }}>
      {groups.length > 1 && (
        <div className="row" style={{ gap: 8 }}>
          {groups.map((g) => (
            <button key={g.id} className={'chip cchip' + (g.id === groupId ? ' on' : '')} style={{ background: g.color, fontWeight: g.id === groupId ? 900 : 600 }} onClick={() => setGid(g.id)}>
              {shortName(g.name)}
            </button>
          ))}
        </div>
      )}
      {!returned && <div className="notice">Les copies de cette classe ne sont pas encore rendues : les élèves ne peuvent pas encore s'autocorriger (case « Copies rendues » dans Barème et réglages).</div>}

      <div className="panel stack" style={{ gap: 8 }}>
        <h3 className="panel-title">Où en est la classe</h3>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="tag ok">{done.length} terminée(s)</span>
          <span className="tag warn">{started.length} en cours</span>
          <span className="tag bad">{todo.length} pas commencée(s)</span>
        </div>
        {gaps.length > 0 && (
          <>
            <span>
              Moyenne estimée par les élèves : <b>{mSelf !== null ? fr(mSelf) : '—'}/20</b> · votre moyenne pour ces mêmes élèves :{' '}
              <b>{mProf !== null ? fr(mProf) : '—'}/20</b>
            </span>
            <span className="small muted">
              {close} proche(s) de votre note (moins de 2 points d'écart) · {over} se surestime(nt) · {under} se sous-estime(nt)
            </span>
          </>
        )}
      </div>

      <div className="panel" style={{ overflowX: 'auto' }}>
        <table className="list" style={{ minWidth: 900 }}>
          <thead>
            <tr>
              <th>Élève</th>
              <th>Ressenti</th>
              <th style={{ textAlign: 'center' }}>Estimée</th>
              <th style={{ textAlign: 'center' }}>Votre note</th>
              <th>Écart</th>
              <th>Ce qu'il en dit</th>
              <th>Messages</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ student, r, sc, mine, prof, gap }) => {
              const t = talk.get(student.id);
              return (
                <tr key={student.id}>
                  <td>
                    <button
                      type="button"
                      className="row clickable"
                      style={{ gap: 8, flexWrap: 'nowrap', border: 'none', background: 'none', padding: 0, font: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                      title="Ouvrir sa copie (Copie par copie)"
                      onClick={() => setParams({ onglet: 'copies', eleve: student.id }, { replace: true })}
                    >
                      <Avatar student={student} size={28} />
                      <span style={{ whiteSpace: 'nowrap' }}>
                        {student.firstName} <span className="muted">{student.lastName}</span>
                      </span>
                    </button>
                  </td>
                  <td>
                    {sc?.feeling !== undefined ? (
                      <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }} title={FEELINGS[sc.feeling]}>
                        <FoxFace mood={sc.feeling} size={32} />
                        <span className="small" style={{ whiteSpace: 'nowrap' }}>{FEELINGS[sc.feeling]}</span>
                      </span>
                    ) : null}
                  </td>
                  <td style={{ textAlign: 'center', fontWeight: 800 }}>
                    {r?.absent ? <span className="muted small">absent</span> : mine ? fr(mine.note20) : sc ? <span className="muted small">en cours</span> : <span className="muted small">—</span>}
                  </td>
                  <td style={{ textAlign: 'center' }}>{prof !== undefined ? fr(prof) : <span className="muted small">—</span>}</td>
                  <td>
                    {gap !== null && (
                      <span className={'tag ' + (Math.abs(gap) < 2 ? 'ok' : 'warn')} style={{ whiteSpace: 'nowrap' }}>
                        {Math.abs(gap) < 2 ? 'proche' : gap > 0 ? `+${fr(gap)} surestime` : `${fr(gap)} sous-estime`}
                      </span>
                    )}
                  </td>
                  <td className="small" style={{ maxWidth: 320 }}>
                    {sc?.comment && <div>« {sc.comment} »</div>}
                    {sc?.before && (
                      <div>
                        <b>Pas compris :</b> {sc.before}
                      </div>
                    )}
                    {sc?.after && (
                      <div>
                        <b>Compris maintenant :</b> {sc.after}
                      </div>
                    )}
                  </td>
                  <td className="small" style={{ maxWidth: 220 }}>
                    <span className="stack" style={{ gap: 4 }}>
                      {t?.n ? (
                        <button
                          type="button"
                          className="btn ghost small"
                          style={{ alignSelf: 'flex-start' }}
                          title={t.last}
                          onClick={() => setParams({ onglet: 'copies', eleve: student.id }, { replace: true })}
                        >
                          <Icon name="message" size={14} /> {t.n} réponse(s) sur la copie
                          {t.unread > 0 && <span className="tag warn" style={{ marginLeft: 4 }}>{t.unread} nouveau(x)</span>}
                        </button>
                      ) : null}
                      <Link to={`/prof/communication?classe=${groupId}&eleve=${student.id}`} className="small" style={{ whiteSpace: 'nowrap' }}>
                        Écrire à {student.firstName}
                      </Link>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
