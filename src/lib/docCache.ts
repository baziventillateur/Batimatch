/**
 * Cache des pièces ouvertes dans la visionneuse (repris de PaceApp) : une pièce du dossier ne change
 * jamais de contenu (son chemin contient son identifiant).
 * Rouvrir un document ne refait ni lien signé ni téléchargement : mémoire pour la session,
 * Cache Storage de l'appareil pour les ouvertures suivantes. Vidé à la déconnexion.
 */
export const DOC_CACHE_NAME = "batimatch-docs-v1";
const DOC_CACHE_MAX = 30;
const MEMORY_MAX = 8;
const memory = new Map<string, Blob>();

const requestFor = (key: string) => new Request(`${location.origin}/__batimatch-doc-cache/${encodeURIComponent(key)}`);
const hasCaches = () => typeof caches !== "undefined";

function remember(key: string, blob: Blob) {
  memory.delete(key);
  memory.set(key, blob);
  while (memory.size > MEMORY_MAX) memory.delete(memory.keys().next().value as string);
}

export async function readCachedDoc(key: string): Promise<Blob | null> {
  const hit = memory.get(key);
  if (hit) {
    remember(key, hit);
    return hit;
  }
  if (!hasCaches()) return null;
  try {
    const res = await (await caches.open(DOC_CACHE_NAME)).match(requestFor(key));
    if (!res) return null;
    const blob = await res.blob();
    remember(key, blob);
    return blob;
  } catch {
    return null;
  }
}

export async function storeCachedDoc(key: string, blob: Blob): Promise<void> {
  remember(key, blob);
  if (!hasCaches()) return;
  try {
    const cache = await caches.open(DOC_CACHE_NAME);
    await cache.put(requestFor(key), new Response(blob, { headers: { "Content-Type": blob.type || "application/octet-stream" } }));
    const keys = await cache.keys(); // ordre d'insertion : les plus anciens d'abord
    for (const old of keys.slice(0, Math.max(0, keys.length - DOC_CACHE_MAX))) await cache.delete(old);
  } catch {
    /* stockage plein ou indisponible : la mémoire suffit pour la session */
  }
}

export async function clearDocCache(): Promise<void> {
  memory.clear();
  if (hasCaches()) await caches.delete(DOC_CACHE_NAME).catch(() => false);
}
