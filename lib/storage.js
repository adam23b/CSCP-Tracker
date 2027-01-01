import { supabase } from "./supabaseClient";

const BUCKET = "media";

// path should be namespaced under the user's own id, e.g. `${userId}/cards/${filename}`
export async function uploadImage(path, file) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
    upsert: true,
    contentType: file.type || "image/png",
  });
  if (error) throw error;
  return path;
}

export async function downloadImage(path) {
  const { data, error } = await supabase.storage.from(BUCKET).download(path);
  if (error) throw error;
  return data;
}

export function publicUrl(path) {
  if (!path) return null;
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

export async function deleteImage(path) {
  if (!path) return;
  await supabase.storage.from(BUCKET).remove([path]);
}

export function newImagePath(userId, folder, extension) {
  const id = Date.now() + "-" + Math.random().toString(36).slice(2, 8);
  return `${userId}/${folder}/${id}.${extension}`;
}

export async function deleteImages(paths) {
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
}

// Where a card's picture is stored says when to show it: "answers" with the
// answer, so it doesn't give it away; "cards" with the question.
export const cardImageFolder = (withQuestion) => (withQuestion ? "cards" : "answers");

export function showImage(path, revealed) {
  return !!path && (revealed || path.split("/")[1] !== "answers");
}
