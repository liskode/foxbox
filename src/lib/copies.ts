// Copies scannées rendues aux élèves : découpage du PDF du scanner, allègement, envoi, liens temporaires,
// archive (ZIP de PDF nommés), suppression et conservation limitée dans le temps.
// Les copies ne sont jamais gardées sur les appareils : elles restent dans le stockage privé « copies ».
import JSZip from 'jszip';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { db, uid, shortName, type Evaluation, type Group, type ScanCopy, type Student } from './db';
import { ONLINE, supabase } from './supabase';
import { dateFor, syncAllShares } from './grading';
import { today } from './dates';

const BUCKET = 'copies';
export const FREE_LIMIT = 1024 * 1024 * 1024; // offre gratuite Supabase : 1 Go de fichiers

// ---------- Lecture et aperçu ----------

export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs.getDocument({ data }).promise;
}

async function renderCanvas(pdf: PDFDocumentProxy, index: number, widthPx: number) {
  const page = await pdf.getPage(index + 1);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: widthPx / base.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return { canvas, wPt: base.width, hPt: base.height };
}

// Image d'une page (aperçu à l'écran)
export async function pageImage(pdf: PDFDocumentProxy, index: number, widthPx = 900): Promise<string> {
  const { canvas } = await renderCanvas(pdf, index, widthPx);
  const url = await new Promise<string>((res) => canvas.toBlob((b) => res(b ? URL.createObjectURL(b) : ''), 'image/jpeg', 0.8));
  canvas.width = canvas.height = 0;
  return url;
}

// ---------- Fabrication d'une copie ----------

// PDF d'une copie à partir de quelques pages du scan, allégé (environ 150 points par pouce, JPEG) :
// l'écriture reste lisible et une page pèse environ 150 Ko.
export async function buildCopyPdf(pdf: PDFDocumentProxy, pages: number[]): Promise<Blob> {
  const { PDFDocument } = await import('pdf-lib');
  const out = await PDFDocument.create();
  for (const i of pages) {
    const probe = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
    const widthPx = Math.min(1600, Math.round((probe.width / 72) * 140));
    const { canvas, wPt, hPt } = await renderCanvas(pdf, i, widthPx);
    const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('image impossible'))), 'image/jpeg', 0.6));
    canvas.width = canvas.height = 0;
    const img = await out.embedJpg(await blob.arrayBuffer());
    const page = out.addPage([wPt, hPt]);
    page.drawImage(img, { x: 0, y: 0, width: wPt, height: hPt });
  }
  const bytes = await out.save();
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

// ---------- Stockage ----------

export async function uploadCopy(evId: string, studentId: string, blob: Blob): Promise<string> {
  const path = `${evId}/${studentId}/${uid()}.pdf`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'application/pdf' });
  if (error) throw new Error(`envoi impossible : ${error.message}`);
  return path;
}

export async function removeFiles(paths: string[]) {
  const list = [...new Set(paths)].filter(Boolean);
  for (let i = 0; i < list.length; i += 100) {
    const { error } = await supabase.storage.from(BUCKET).remove(list.slice(i, i + 100));
    if (error) throw new Error(`suppression impossible : ${error.message}`);
  }
}

// Lien temporaire (1 heure) ; avec un nom de fichier, le lien télécharge au lieu d'afficher
export async function copyUrl(path: string, downloadName?: string): Promise<string> {
  if (!ONLINE) throw new Error('copie disponible seulement en ligne');
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600, downloadName ? { download: downloadName } : undefined);
  if (error || !data) throw new Error('copie introuvable ou pas encore publiée');
  return data.signedUrl;
}

export async function downloadCopy(path: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(BUCKET).download(path);
  if (error || !data) throw new Error('copie introuvable');
  return data;
}

// Enregistre les copies d'une évaluation et met à jour ce que voient les élèves
export async function saveCopies(ev: Evaluation, copies: Record<string, ScanCopy>) {
  const next: Evaluation = { ...ev, copies: Object.keys(copies).length ? copies : undefined };
  await db.evaluations.put(next);
  await syncAllShares(next);
  return next;
}

// Supprime toutes les copies d'une évaluation (fichiers en ligne et liste)
export async function deleteAllCopies(ev: Evaluation) {
  const paths = Object.values(ev.copies ?? {}).map((c) => c.path);
  if (paths.length) await removeFiles(paths);
  const next: Evaluation = { ...ev, copies: undefined, copiesVisible: undefined };
  await db.evaluations.put(next);
  await syncAllShares(next);
}

// ---------- Archive ----------

const clean = (t: string) =>
  t
    .replace(/[\\/:*?"<>|\n\r\t]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

// « 2026-2027_4A_DUPONT Marie_2026-12-11_Contrôle circuits.pdf »
export function archiveName(ev: Evaluation, s: Student, g?: Group) {
  const date = dateFor(ev, g?.id);
  const parts = [g?.schoolYear ?? '', g ? shortName(g.name) : '', `${s.lastName.toUpperCase()} ${s.firstName}`, date, ev.name];
  return clean(parts.filter(Boolean).join('_')) + '.pdf';
}

async function groupOf(ev: Evaluation, studentId: string) {
  const ms = await db.memberships.where('studentId').equals(studentId).toArray();
  const gid = ms.find((m) => ev.groupIds.includes(m.groupId))?.groupId ?? ev.groupIds[0];
  return gid ? db.groups.get(gid) : undefined;
}

// ZIP des copies d'une ou plusieurs évaluations (un dossier par évaluation quand il y en a plusieurs)
export async function archiveZip(evs: Evaluation[], progress?: (done: number, total: number) => void): Promise<Blob> {
  const zip = new JSZip();
  const items = evs.flatMap((ev) => Object.entries(ev.copies ?? {}).map(([sid, c]) => ({ ev, sid, c })));
  let done = 0;
  for (const { ev, sid, c } of items) {
    const s = await db.students.get(sid);
    const g = await groupOf(ev, sid);
    const name = s ? archiveName(ev, s, g) : `${sid}.pdf`;
    const folder = evs.length > 1 ? clean(`${g?.schoolYear ?? ''}_${ev.date}_${ev.name}`) + '/' : '';
    zip.file(folder + name, await downloadCopy(c.path));
    progress?.(++done, items.length);
  }
  return zip.generateAsync({ type: 'blob' });
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const zipName = (ev: Evaluation) => clean(`Copies_${ev.date}_${ev.name}`) + '.zip';

// ---------- Conservation ----------

export const DEFAULT_KEEP = '08-31';

// Date de suppression des copies d'une évaluation : la date choisie (MM-JJ) qui suit la rentrée de son année scolaire
export function expiryOf(ev: Evaluation, keep = DEFAULT_KEEP): string {
  const [y, m] = ev.date.split('-').map(Number);
  const startYear = m >= 9 ? y : y - 1; // année scolaire : septembre → août
  const km = Number(keep.slice(0, 2));
  return `${km >= 9 ? startYear : startYear + 1}-${keep}`;
}

export async function keepUntil(teacherId: string) {
  return (await db.teachers.get(teacherId))?.copiesKeepUntil ?? DEFAULT_KEEP;
}

// Évaluations du professeur dont les copies sont à supprimer bientôt (dans les 30 jours) ou déjà dépassées
export async function expiringCopies(teacherId: string, withinDays = 30) {
  const keep = await keepUntil(teacherId);
  const limit = new Date(Date.now() + withinDays * 864e5).toISOString().slice(0, 10);
  const evs = (await db.evaluations.toArray()).filter((e) => (e.ownerId ?? teacherId) === teacherId && Object.keys(e.copies ?? {}).length);
  return evs.filter((e) => expiryOf(e, keep) <= limit).map((e) => ({ ev: e, expiry: expiryOf(e, keep) }));
}

// Suppression automatique (au démarrage, côté professeur) des copies dont la date de conservation est passée
export async function purgeExpiredCopies(teacherId: string) {
  if (!ONLINE) return 0;
  const t = today();
  let n = 0;
  for (const { ev, expiry } of await expiringCopies(teacherId, 0))
    if (expiry < t) {
      try {
        await deleteAllCopies(ev);
        n++;
      } catch (e) {
        console.warn('FoxBox : copies non supprimées', ev.name, e);
      }
    }
  return n;
}

// Place occupée par les fichiers en ligne (octets), par espace de stockage
export async function storageUsed(): Promise<{ total: number; copies: number } | null> {
  if (!ONLINE) return null;
  const { data, error } = await supabase.rpc('storage_used');
  if (error || !data) return null;
  const rows = data as { bucket: string; bytes: number }[];
  return { total: rows.reduce((a, r) => a + Number(r.bytes), 0), copies: Number(rows.find((r) => r.bucket === BUCKET)?.bytes ?? 0) };
}

export const mo = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} Ko` : `${(bytes / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: bytes < 10 * 1024 * 1024 ? 1 : 0 })} Mo`;
