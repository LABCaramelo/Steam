import { supabase } from "../../supabase";
import type { DocumentData } from "./editor/model/types";

export interface PranchetaFileInfo {
  id: string;
  name: string;
  size_bytes: number;
  thumbnail?: string | null;
  created_at: string;
  updated_at: string;
}
export interface PranchetaFile extends PranchetaFileInfo { document: DocumentData }
export interface PranchetaRepo {
  listFiles(): Promise<PranchetaFileInfo[]>;
  getFile(id: string): Promise<PranchetaFile>;
  createFile(document: DocumentData, thumbnail?: string | null): Promise<PranchetaFile>;
  saveFile(id: string, document: DocumentData, expectedUpdatedAt: string, thumbnail?: string | null): Promise<PranchetaFileInfo>;
  saveThumbnail?(id: string, thumbnail: string): Promise<PranchetaFileInfo | null | void>;
  deleteFile(id: string, expectedUpdatedAt: string): Promise<void>;
}

export class PranchetaConflictError extends Error {
  constructor() {
    super("Este arquivo mudou em outra aba ou não está mais disponível. Reabra a versão salva ou salve seu trabalho como uma cópia.");
    this.name = "PranchetaConflictError";
  }
}

const META = "id, name, size_bytes, thumbnail, created_at, updated_at";
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

export function documentPayload(document: DocumentData, thumbnail?: string | null) {
  const name = document.name.trim();
  if (!name || name.length > 200) throw new Error("Use um nome de 1 a 200 caracteres.");
  const thumb = thumbnail !== undefined ? thumbnail : ((document as { thumbnail?: string | null }).thumbnail ?? null);
  const docToSave = thumb ? { ...document, name, thumbnail: thumb } : { ...document, name };
  const size_bytes = new TextEncoder().encode(JSON.stringify(docToSave)).byteLength;
  if (size_bytes > MAX_DOCUMENT_BYTES) throw new Error("Este arquivo passou de 25 MB. Reduza as imagens antes de salvar.");
  const payload: { name: string; document: DocumentData; size_bytes: number; thumbnail?: string | null } = {
    name,
    document: docToSave,
    size_bytes,
  };
  if (thumb !== undefined) {
    payload.thumbnail = thumb;
  }
  return payload;
}

/** Every request filters the signed-in owner; the database also enforces ownership and has_tool. */
export function createSupabasePranchetaRepo(userId: string): PranchetaRepo {
  if (!userId) throw new Error("Entre no LAB para abrir seus arquivos.");
  return {
    async listFiles() {
      const { data, error } = await supabase.from("prancheta_files").select(META)
        .eq("user_id", userId).order("updated_at", { ascending: false }).limit(7);
      if (error) throw new Error(error.message);
      return (data ?? []) as PranchetaFileInfo[];
    },
    async getFile(id) {
      const { data, error } = await supabase.from("prancheta_files").select(`${META}, document`)
        .eq("user_id", userId).eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Arquivo não encontrado ou acesso indisponível.");
      return data as PranchetaFile;
    },
    async createFile(document, thumbnail) {
      const { data, error } = await supabase.from("prancheta_files")
        .insert({ ...documentPayload(document, thumbnail), user_id: userId })
        .select(`${META}, document`).single();
      if (error) throw new Error(error.message);
      return data as PranchetaFile;
    },
    async saveFile(id, document, expectedUpdatedAt, thumbnail) {
      const { data, error } = await supabase.from("prancheta_files").update(documentPayload(document, thumbnail))
        .eq("user_id", userId).eq("id", id).eq("updated_at", expectedUpdatedAt)
        .select(META).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) {
        // Tenta recuperar caso a alteração no updated_at tenha sido causada pela miniatura em segundo plano
        const current = await supabase.from("prancheta_files").select(`${META}, document`)
          .eq("user_id", userId).eq("id", id).maybeSingle();
        if (current?.data) {
          const retry = await supabase.from("prancheta_files").update(documentPayload(document, thumbnail ?? current.data.thumbnail))
            .eq("user_id", userId).eq("id", id).eq("updated_at", current.data.updated_at)
            .select(META).maybeSingle();
          if (retry?.data) return retry.data as PranchetaFileInfo;
        }
        throw new PranchetaConflictError();
      }
      return data as PranchetaFileInfo;
    },
    async saveThumbnail(id, thumbnail) {
      const { data, error } = await supabase.from("prancheta_files").update({ thumbnail })
        .eq("user_id", userId).eq("id", id)
        .select(META).maybeSingle();
      if (error) console.warn("Failed to update thumbnail in database:", error.message);
      return (data ?? null) as PranchetaFileInfo | null;
    },
    async deleteFile(id, expectedUpdatedAt) {
      const { data, error } = await supabase.from("prancheta_files").delete()
        .eq("user_id", userId).eq("id", id).eq("updated_at", expectedUpdatedAt)
        .select("id").maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new PranchetaConflictError();
    },
  };
}

export { createSociPranchetaRepo, type SociPranchetaRepo, type SociRepoOptions } from "./sociRepo";
