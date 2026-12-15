// Synchronisation entre la base locale (navigateur) et la base en ligne (Supabase).
// Toute écriture locale est notée dans `outbox` puis envoyée ; les changements des autres appareils
// sont récupérés périodiquement (curseur `updated_at` par table). Les règles d'accès de la base
// garantissent que chacun ne reçoit que ce qu'il a le droit de voir.
import Dexie, { type Transaction } from 'dexie';
import { db } from './db';
import { ONLINE, supabase } from './supabase';
import { isDemo } from './demoMode';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface TableSpec {
  remote: string;
  cols: (o: Obj) => Obj; // colonnes utilisées par les règles d'accès
  updateOnly?: boolean; // lignes créées uniquement côté serveur
  owner?: boolean; // l'auteur (owner_id) est recopié dans l'objet reçu (ownerId) : sert à savoir qui peut modifier
}

let me: string | null = null;
export const setSyncUser = (id: string | null) => (me = id);

const SPECS: Record<string, TableSpec> = {
  teachers: { remote: 'teachers', cols: () => ({}), updateOnly: true },
  students: { remote: 'students', cols: () => ({}), updateOnly: true },
  groups: { remote: 'groups', cols: (g) => ({ teacher_ids: g.teacherIds, editor_ids: g.editorIds ?? [] }) },
  memberships: { remote: 'memberships', cols: (m) => ({ group_id: m.groupId, student_id: m.studentId }) },
  cards: { remote: 'cards', cols: (c) => ({ owner_id: c.ownerId ?? me }), owner: true },
  units: { remote: 'units', cols: (u) => ({ owner_id: u.ownerId ?? me, editor_ids: u.editorIds ?? [] }), owner: true },
  unitCards: { remote: 'unit_cards', cols: (u) => ({ owner_id: u.ownerId ?? me, unit_id: u.unitId, card_id: u.cardId }), owner: true },
  publications: { remote: 'publications', cols: (p) => ({ group_id: p.groupId }) },
  studentCards: { remote: 'student_cards', cols: (s) => ({ student_id: s.studentId }) },
  reviews: { remote: 'reviews', cols: (r) => ({ student_id: r.studentId }) },
  trombi: { remote: 'trombi', cols: (t) => ({ teacher_id: t.teacherId }) },
  imports: { remote: 'imports', cols: (i) => ({ owner_id: i.ownerId ?? me }) },
  notes: { remote: 'notes', cols: (n) => ({ teacher_id: n.teacherId, student_id: n.studentId }) },
  evaluations: { remote: 'evaluations', cols: (e) => ({ owner_id: e.ownerId ?? me, group_ids: e.groupIds ?? [] }), owner: true },
  results: { remote: 'results', cols: (r) => ({ student_id: r.studentId }) },
  resultShares: { remote: 'result_shares', cols: (r) => ({ student_id: r.studentId }) },
  periods: { remote: 'periods', cols: (p) => ({ owner_id: p.ownerId ?? me }), owner: true },
  classStats: { remote: 'class_stats', cols: (s) => ({ group_id: s.groupId }) },
  selfChecks: { remote: 'self_checks', cols: (s) => ({ student_id: s.studentId, teacher_id: s.teacherId }) },
  parentMessages: { remote: 'parent_messages', cols: (m) => ({ teacher_id: m.teacherId, student_id: m.studentId }) },
  todos: { remote: 'todos', cols: (t) => ({ teacher_id: t.teacherId }) },
  classNotes: { remote: 'class_notes', cols: (n) => ({ teacher_id: n.teacherId }) },
  absences: { remote: 'absences', cols: (a) => ({ teacher_id: a.teacherId, student_id: a.studentId }) },
  tutoringSessions: { remote: 'tutoring_sessions', cols: (t) => ({ group_id: t.groupId }) },
  sessionNotes: { remote: 'session_notes', cols: (n) => ({ teacher_id: n.teacherId, student_id: n.studentId, kind: n.kind }) },
  tutoringFiles: { remote: 'tutoring_files', cols: (f) => ({ group_id: f.groupId, author_id: f.authorId }) },
  homeworkChecks: { remote: 'homework_checks', cols: (h) => ({ group_id: h.groupId, student_id: h.studentId }) },
  parents: { remote: 'parents', cols: () => ({}), updateOnly: true },
  billing: { remote: 'billing', cols: (b) => ({ teacher_id: b.teacherId, student_id: b.studentId }) },
  payments: { remote: 'payments', cols: (p) => ({ teacher_id: p.teacherId, student_id: p.studentId }) },
  messages: {
    remote: 'messages',
    cols: (m) => ({ teacher_id: m.teacherId, student_id: m.studentId, thread: m.thread, author_id: m.authorId, ...(m.recipients ? { recipient_ids: m.recipients } : {}) }),
  },
  messageReads: { remote: 'message_reads', cols: (r) => ({ user_id: r.userId }) },
  meetings: { remote: 'meetings', cols: (m) => ({ teacher_id: m.teacherId, group_ids: m.groupIds }) },
  meetingBookings: { remote: 'meeting_bookings', cols: (b) => ({ meeting_id: b.meetingId, teacher_id: b.teacherId, student_id: b.studentId, slot: b.slot }) },
  visits: { remote: 'visits', cols: (v) => ({ user_id: v.userId, student_ids: v.studentIds }) },
  assessments: { remote: 'assessments', cols: (a) => ({ student_id: a.studentId, author_id: a.authorId }) },
  pfNotions: { remote: 'pf_notions', cols: (n) => ({ owner_id: n.ownerId ?? me }) },
  pfChapters: { remote: 'pf_chapters', cols: (c) => ({ owner_id: c.ownerId ?? me, published: c.published, notion_ids: c.notionIds }) },
  pfCardNotions: { remote: 'pf_card_notions', cols: (l) => ({ owner_id: l.ownerId ?? me, notion_id: l.notionId, card_id: l.cardId }) },
  cardDrafts: { remote: 'card_drafts', cols: (d) => ({ owner_id: d.ownerId ?? me }) },
  visitors: { remote: 'visitors', cols: () => ({}), updateOnly: true },
  pfDeck: { remote: 'pf_deck', cols: (d) => ({ visitor_id: d.visitorId }) },
  pfReviews: { remote: 'pf_reviews', cols: (r) => ({ visitor_id: r.visitorId }) },
  pfMessages: { remote: 'pf_messages', cols: (m) => ({ visitor_id: m.visitorId, author_id: m.authorId }) },
};

// Contenu public de Physifox : relu en entier (un chapitre retiré du site doit disparaître de la copie locale)
const PF_PUBLIC = ['pfChapters', 'pfNotions', 'pfCardNotions'];
const PF_PRIVATE = ['cardDrafts', 'visitors', 'pfDeck', 'pfReviews', 'pfMessages'];
// Un visiteur ne reçoit que ses données et les flashcards publiées ; élèves et parents ne reçoivent rien de Physifox
const VISITOR_TABLES = ['cards', 'visitors', 'pfDeck', 'pfReviews', 'pfMessages'];
let syncRole: string | null = null;
const tablesToPull = () =>
  Object.entries(SPECS).filter(([name]) =>
    syncRole === 'visiteur' ? VISITOR_TABLES.includes(name) : syncRole === 'prof' || (!PF_PUBLIC.includes(name) && !PF_PRIVATE.includes(name)),
  );

// ---------- Envoi ----------

type Listener = (s: SyncState) => void;
export interface SyncState {
  pending: number;
  syncing: boolean;
  error?: string;
  failed?: number; // modifications refusées par le serveur (mises de côté)
  lastSync?: number;
}
let state: SyncState = { pending: 0, syncing: false };
const listeners = new Set<Listener>();
const emit = (patch: Partial<SyncState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
};
export function subscribeSync(l: Listener) {
  listeners.add(l);
  l(state);
  return () => listeners.delete(l);
}

function enqueue(table: string, id: string, del: boolean) {
  if (!me) return; // aucune modification n'est notée hors session (ex. pendant la déconnexion)
  if (isDemo()) return; // démo : on peut cliquer partout, rien n'est envoyé
  db.outbox.put({ key: `${table}|${id}`, table, id, del }).then(async () => {
    emit({ pending: await db.outbox.count() });
    schedulePush();
  });
}

let hooksInstalled = false;
function installHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  const watch = (name: string) => {
    const t = db.table(name);
    const note = (key: unknown, tx: Transaction, del: boolean) => {
      if ((tx as unknown as { __remote?: boolean }).__remote) return;
      tx.on('complete', () => enqueue(name, String(key), del));
    };
    t.hook('creating', function (key, obj, tx) {
      note(key ?? (obj as Obj).id, tx, false);
    });
    t.hook('updating', function (_mods, key, _obj, tx) {
      note(key, tx, false);
    });
    t.hook('deleting', function (key, _obj, tx) {
      note(key, tx, true);
    });
  };
  [...Object.keys(SPECS), 'media'].forEach(watch);
}

// soutien : « sout/groupe/fichier » ; photos d'élèves : « élève/fichier » ; documents de séance : « doc-… » ; le reste : images des cartes
const bucketOf = (mediaId: string) =>
  mediaId.startsWith('pf-') ? 'physifox' : mediaId.startsWith('msg/') ? 'messages' : mediaId.startsWith('sout/') ? 'soutien' : mediaId.includes('/') ? 'photos' : mediaId.startsWith('doc-') ? 'docs' : 'cards';

let pushTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePush() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    push().catch((e) => emit({ error: String(e.message ?? e) }));
  }, 400);
}

let pushing = false;
// Envoi d'un groupe d'éléments d'une même table (lève une erreur si le serveur refuse)
async function pushGroup(table: string, ids: string[], explicitDelete: Set<string>) {
  if (table === 'media') {
    for (const id of ids) {
      const m = await db.media.get(id);
      const bucket = supabase.storage.from(bucketOf(id));
      if (!m && !explicitDelete.has(`media|${id}`)) continue;
      if (m) {
        let ok = m.blob.size > 0;
        try {
          if (ok) await m.blob.slice(0, 8).arrayBuffer();
        } catch {
          ok = false;
        }
        if (!ok) throw new Error(`fichier « ${m.name} » illisible sur cet ordinateur : retirez-le puis ajoutez-le à nouveau`);
      }
      const { error } = m ? await bucket.upload(id, m.blob, { upsert: true, contentType: m.blob.type }) : await bucket.remove([id]);
      if (error) throw error;
    }
    return;
  }
  const spec = SPECS[table];
  const objs = await db.table(table).bulkGet(ids);
  const rows = ids
    .map((id, i) => {
      const o = objs[i] as Obj | undefined;
      if (o) return { id, data: o, deleted: false, ...spec.cols(o) };
      // Absent de la copie locale : on ne supprime en ligne que sur demande explicite
      return explicitDelete.has(`${table}|${id}`) ? { id, deleted: true } : null;
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)
    // Connexion notée sous un autre compte dans ce navigateur (élève ou parent de test) : elle n'est pas à envoyer
    .filter((r) => table !== 'visits' || !(r as Obj).user_id || (r as Obj).user_id === me);
  if (spec.updateOnly) {
    for (const r of rows) {
      const { error } = await supabase.from(spec.remote).update({ data: (r as Obj).data, deleted: r.deleted }).eq('id', r.id);
      if (error) throw error;
    }
    return;
  }
  // Ligne écrite par quelqu'un d'autre (ex. document déposé par l'élève, rattaché à une séance par le professeur) :
  // elle existe déjà en ligne, on la modifie (les règles refusent de la « recréer » au nom d'un autre auteur)
  const foreign = rows.filter((r) => me && !r.deleted && (r as Obj).author_id && (r as Obj).author_id !== me);
  for (const r of foreign) {
    const { error } = await supabase.from(spec.remote).update({ data: (r as Obj).data, deleted: false }).eq('id', r.id);
    if (error) throw error;
  }
  const live = rows.filter((r) => !r.deleted && !foreign.includes(r));
  const dead = rows.filter((r) => r.deleted).map((r) => r.id);
  if (live.length) {
    const { error } = await supabase.from(spec.remote).upsert(live);
    if (error) throw error;
  }
  if (dead.length) {
    const { error } = await supabase.from(spec.remote).update({ deleted: true }).in('id', dead);
    if (error) throw error;
  }
}

const errText = (e: unknown) => String((e as Error)?.message ?? e);
// Coupure réseau : on réessaiera plus tard (rien n'est mis de côté)
const isNetwork = (e: unknown) => /fetch|network|load failed|timeout|offline/i.test(errText(e));

async function emitFailures() {
  const failed = await db.outbox.filter((o) => !!o.err).toArray();
  emit({
    pending: await db.outbox.count(),
    failed: failed.length,
    error: failed.length ? `${failed.length} modification(s) refusée(s) par le serveur — ${failed[0].table} : ${failed[0].err}` : undefined,
  });
}

export async function push() {
  if (!ONLINE || pushing || !me) return;
  pushing = true;
  try {
    for (;;) {
      const batch = await db.outbox.filter((o) => !o.err).limit(200).toArray();
      if (!batch.length) break;
      const byTable = new Map<string, string[]>();
      const explicitDelete = new Set(batch.filter((b) => b.del).map((b) => b.key));
      batch.forEach((b) => byTable.set(b.table, [...(byTable.get(b.table) ?? []), b.id]));
      for (const [table, ids] of byTable) {
        try {
          await pushGroup(table, ids, explicitDelete);
          await db.outbox.bulkDelete(ids.map((id) => `${table}|${id}`));
        } catch (e) {
          if (isNetwork(e)) throw e;
          // Un élément refusé ne doit pas bloquer les autres : on les envoie un par un
          for (const id of ids) {
            try {
              await pushGroup(table, [id], explicitDelete);
              await db.outbox.delete(`${table}|${id}`);
            } catch (e2) {
              if (isNetwork(e2)) throw e2;
              console.error('FoxBox : envoi refusé', table, id, e2);
              await db.outbox.update(`${table}|${id}`, { err: errText(e2) });
            }
          }
        }
      }
      emit({ pending: await db.outbox.count() });
    }
  } finally {
    pushing = false;
  }
}

// Remet en file les éléments refusés (nouvel essai)
export async function retryFailed() {
  await db.outbox.toCollection().modify((o) => {
    delete o.err;
  });
  await syncNow();
}

// ---------- Réception ----------

const OVERLAP_MS = 5 * 60_000; // marge relue à chaque réception
// Réparation : les copies locales qui ont pu manquer des lignes (avant la marge ci-dessus) retéléchargent tout une fois
const RESYNC = 'resync:2026-11-21';
async function repairOnce() {
  if (await db.meta.get(RESYNC)) return;
  await db.meta.where('key').startsWith('cursor:').delete();
  await db.meta.put({ key: RESYNC, value: Date.now() });
}

async function pullTable(name: string, spec: TableSpec) {
  const cursorKey = `cursor:${name}`;
  let cursor = ((await db.meta.get(cursorKey))?.value as string | undefined) ?? '1970-01-01T00:00:00Z';
  // Une ligne horodatée au début d'un envoi long n'est visible qu'à la fin de cet envoi : un autre appareil a pu
  // avancer son curseur au-delà entre-temps. On relit donc à chaque fois les dernières minutes (première page).
  let from = new Date(Math.max(0, new Date(cursor).getTime() - OVERLAP_MS)).toISOString();
  for (;;) {
    const columns: string = spec.owner ? 'id, data, deleted, updated_at, owner_id' : 'id, data, deleted, updated_at';
    const { data, error } = (await supabase
      .from(spec.remote)
      .select(columns)
      .gt('updated_at', from)
      .order('updated_at')
      .limit(1000)) as unknown as { data: Obj[]; error: Error | null };
    if (error) throw error;
    if (!data.length) break;
    const pending = new Set((await db.outbox.where('key').startsWith(`${name}|`).toArray()).map((o) => o.id));
    await db.transaction('rw', db.table(name), db.meta, async () => {
      (Dexie.currentTransaction as unknown as { __remote: boolean }).__remote = true;
      const put = data
        .filter((r) => !r.deleted && !pending.has(r.id))
        .map((r) => (spec.owner && r.owner_id && r.data.ownerId !== r.owner_id ? { ...r.data, ownerId: r.owner_id } : r.data));
      const del = data.filter((r) => r.deleted && !pending.has(r.id)).map((r) => r.id);
      if (put.length) await db.table(name).bulkPut(put);
      if (del.length) await db.table(name).bulkDelete(del);
      const last = data[data.length - 1].updated_at;
      if (last > cursor) cursor = last;
      from = last;
      await db.meta.put({ key: cursorKey, value: cursor });
    });
    if (data.length < 1000) break;
  }
}

// Chapitres publiés : lisibles sans compte
export async function pullPublic() {
  if (!ONLINE) return;
  for (const name of PF_PUBLIC) {
    const { data, error } = await supabase.from(SPECS[name].remote).select('data').eq('deleted', false);
    if (error) throw error;
    await db.transaction('rw', db.table(name), async () => {
      (Dexie.currentTransaction as unknown as { __remote: boolean }).__remote = true;
      await db.table(name).clear();
      await db.table(name).bulkPut(data.map((r) => r.data));
    });
  }
}

export async function pull() {
  if (!ONLINE || !me) return;
  // Une table en erreur n'empêche pas de recevoir les autres
  let first: unknown;
  if (syncRole === 'visiteur') await pullPublic().catch((e) => (first ??= e));
  for (const [name, spec] of tablesToPull())
    try {
      await pullTable(name, spec);
    } catch (e) {
      console.error('FoxBox : réception impossible', name, e);
      first ??= new Error(`réception ${name} : ${errText(e)}`);
    }
  if (first) throw first;
}

let running = false;
export async function syncNow() {
  if (!ONLINE || !me || running) return;
  running = true;
  emit({ syncing: true });
  try {
    await push();
    await pull();
    emit({ syncing: false, lastSync: Date.now() });
    await emitFailures();
  } catch (e) {
    emit({ syncing: false, error: String((e as Error).message ?? e) });
  } finally {
    running = false;
  }
}

// Téléchargement d'une image absente de la copie locale
export async function fetchMedia(id: string): Promise<Blob | null> {
  if (!ONLINE) return null;
  const { data, error } = await supabase.storage.from(bucketOf(id)).download(id);
  if (error || !data) return null;
  // Copie locale pour la prochaine fois. Safari sur iPhone refuse parfois d'enregistrer une image :
  // ce n'est pas grave, l'image téléchargée s'affiche quand même (elle sera re-téléchargée plus tard).
  try {
    await db.transaction('rw', db.media, async () => {
      (Dexie.currentTransaction as unknown as { __remote: boolean }).__remote = true;
      await db.media.put({ id, name: id, blob: data });
    });
  } catch (e) {
    console.warn('Image non gardée sur cet appareil', id, e);
  }
  return data;
}

let timer: ReturnType<typeof setInterval> | null = null;
export async function startSync(userId: string, role?: string) {
  if (!ONLINE) return;
  setSyncUser(userId);
  syncRole = role ?? null;
  installHooks();
  // Visiteur : une flashcard ancienne peut devenir publique, on relit donc les flashcards à chaque ouverture
  if (role === 'visiteur') await db.meta.delete('cursor:cards');
  await repairOnce();
  // Accusés de lecture (15/12/2026) : le professeur relit une fois les marques de lecture de ses élèves
  if (role === 'prof' && !(await db.meta.get('reads:2026-12-15'))) {
    await db.meta.delete('cursor:messageReads');
    await db.meta.put({ key: 'reads:2026-12-15', value: Date.now() });
  }
  // Au chargement, on retente les envois refusés lors d'une session précédente
  await db.outbox.toCollection().modify((o) => {
    delete o.err;
  });
  await syncNow();
  if (!timer) {
    timer = setInterval(syncNow, 60_000);
    window.addEventListener('focus', () => syncNow());
    window.addEventListener('online', () => syncNow());
  }
}

export async function stopSync() {
  if (timer) clearInterval(timer);
  timer = null;
  try {
    await push();
  } catch {
    /* hors ligne : les modifications non envoyées sont perdues à la déconnexion */
  }
  setSyncUser(null);
  syncRole = null;
  // Un autre utilisateur peut se connecter sur cet appareil : on vide la copie locale.
  // Cet effacement est purement local : il ne doit surtout pas être envoyé en ligne comme une suppression.
  await db.transaction('rw', db.tables, async () => {
    (Dexie.currentTransaction as unknown as { __remote: boolean }).__remote = true;
    for (const t of db.tables) await t.clear();
  });
  await db.outbox.clear();
}

// Modifications locales qui reflètent une action déjà faite côté serveur : à ne pas renvoyer
export async function localOnly(tables: string[], fn: () => Promise<void>) {
  await db.transaction('rw', tables.map((t) => db.table(t)), async () => {
    (Dexie.currentTransaction as unknown as { __remote: boolean }).__remote = true;
    await fn();
  });
}
