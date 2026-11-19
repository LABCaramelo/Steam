import type { DocumentData } from "./editor/model/types";
import { documentPayload, PranchetaConflictError, type PranchetaFile, type PranchetaFileInfo, type PranchetaRepo } from "./repo";

export interface SociRepoOptions {
  baseUrl?: string;
  workspace?: string;
  authToken?: string;
}

export interface SociWorkspaceItem {
  id: string;
  name: string;
}

export interface SociPranchetaRepo extends PranchetaRepo {
  getWorkspace(): string;
  setWorkspace(workspace: string): void;
  listWorkspaces(): Promise<SociWorkspaceItem[]>;
  exportToMedia(id: string, name?: string, dataUri?: string): Promise<{ ok: boolean; fileId: string }>;
  sendToSocial(id: string, body?: string, scheduledAt?: string, dataUri?: string): Promise<{ ok: boolean; postId: string; fileId: string }>;
  listTemplates(): Promise<{ templates: any[]; presets: any[] }>;
  useTemplate(templateId: string): Promise<{ id: string; files: any[] }>;
}

/**
 * Cria o repositório da Prancheta conectado diretamente às subcontas do ecossistema soci.
 * Suporta isolamento multi-tenant por subconta, exportação para Mídia Drive e Social Planner.
 */
export function createSociPranchetaRepo(options: string | SociRepoOptions = "demo"): SociPranchetaRepo {
  let workspace = typeof options === "string" ? options : (options.workspace || "demo");
  const baseUrl = (typeof options === "object" && options.baseUrl ? options.baseUrl : "http://127.0.0.1:4317").replace(/\/$/, "");
  const authToken = typeof options === "object" ? options.authToken : undefined;

  const authHeaders = () => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (authToken) headers["Authorization"] = `Bearer ${authToken}`;
    return headers;
  };

  const wsParam = () => `workspace=${encodeURIComponent(workspace)}`;

  const repo: SociPranchetaRepo = {
    getWorkspace() {
      return workspace;
    },
    setWorkspace(next: string) {
      if (next && next.trim()) workspace = next.trim();
    },
    async listWorkspaces() {
      try {
        const res = await fetch(`${baseUrl}/api/workspaces`, {
          headers: authHeaders()
        });
        if (!res.ok) return [{ id: workspace, name: workspace }];
        const data = await res.json();
        return (data.workspaces || []).map((w: any) => ({
          id: w.id,
          name: w.name || w.profile?.name || w.id
        }));
      } catch {
        return [{ id: workspace, name: workspace }];
      }
    },
    async listFiles() {
      const res = await fetch(`${baseUrl}/api/prancheta/files?${wsParam()}`, {
        headers: authHeaders()
      });
      if (!res.ok) throw new Error(`Falha ao listar arquivos da subconta ${workspace} (${res.status})`);
      const data = await res.json();
      return (data.files || []) as PranchetaFileInfo[];
    },
    async getFile(id: string) {
      const res = await fetch(`${baseUrl}/api/prancheta/file?${wsParam()}&id=${encodeURIComponent(id)}`, {
        headers: authHeaders()
      });
      if (!res.ok) {
        if (res.status === 404) throw new Error("Arquivo não encontrado ou acesso indisponível.");
        throw new Error(`Falha ao abrir arquivo da prancheta (${res.status})`);
      }
      const data = await res.json();
      return data as PranchetaFile;
    },
    async createFile(document: DocumentData, thumbnail?: string | null) {
      const payload = documentPayload(document, thumbnail);
      const res = await fetch(`${baseUrl}/api/prancheta/save?${wsParam()}`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          name: payload.name,
          document: payload.document,
          thumbnail: payload.thumbnail,
          size_bytes: payload.size_bytes
        })
      });
      if (!res.ok) throw new Error(`Erro ao criar arquivo na subconta ${workspace} (${res.status})`);
      const data = await res.json();
      const file = await repo.getFile(data.id);
      return file;
    },
    async saveFile(id: string, document: DocumentData, expectedUpdatedAt: string, thumbnail?: string | null) {
      const payload = documentPayload(document, thumbnail);
      const res = await fetch(`${baseUrl}/api/prancheta/save?${wsParam()}`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          id,
          name: payload.name,
          document: payload.document,
          thumbnail: payload.thumbnail,
          size_bytes: payload.size_bytes,
          expectedUpdatedAt
        })
      });
      if (!res.ok) {
        if (res.status === 409) throw new PranchetaConflictError();
        throw new Error(`Erro ao salvar na subconta ${workspace} (${res.status})`);
      }
      const data = await res.json();
      if (data.file) return data.file as PranchetaFileInfo;
      const updated = await repo.getFile(id);
      return {
        id: updated.id,
        name: updated.name,
        size_bytes: updated.size_bytes,
        thumbnail: updated.thumbnail,
        created_at: updated.created_at,
        updated_at: updated.updated_at
      };
    },
    async saveThumbnail(id: string, thumbnail: string) {
      try {
        const res = await fetch(`${baseUrl}/api/prancheta/save?${wsParam()}`, {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ id, thumbnail })
        });
        if (!res.ok) return null;
        const data = await res.json();
        return (data.file ?? null) as PranchetaFileInfo | null;
      } catch {
        return null;
      }
    },
    async deleteFile(id: string, _expectedUpdatedAt: string) {
      const res = await fetch(`${baseUrl}/api/prancheta/delete?${wsParam()}`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ id })
      });
      if (!res.ok) throw new Error(`Erro ao excluir arquivo na subconta ${workspace}`);
    },
    async exportToMedia(id: string, name?: string, dataUri?: string) {
      const res = await fetch(`${baseUrl}/api/prancheta/export-media?${wsParam()}`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ id, name, data: dataUri })
      });
      if (!res.ok) throw new Error(`Erro ao exportar para o Mídia Drive (${res.status})`);
      return (await res.json()) as { ok: boolean; fileId: string };
    },
    async sendToSocial(id: string, body?: string, scheduledAt?: string, dataUri?: string) {
      const res = await fetch(`${baseUrl}/api/prancheta/to-social?${wsParam()}`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ id, body, scheduledAt, data: dataUri })
      });
      if (!res.ok) throw new Error(`Erro ao enviar para o Social Planner (${res.status})`);
      return (await res.json()) as { ok: boolean; postId: string; fileId: string };
    },
    async listTemplates() {
      const res = await fetch(`${baseUrl}/api/prancheta/templates?${wsParam()}`, {
        headers: authHeaders()
      });
      if (!res.ok) throw new Error(`Erro ao buscar templates da prancheta (${res.status})`);
      return await res.json();
    },
    async useTemplate(templateId: string) {
      const res = await fetch(`${baseUrl}/api/prancheta/template-use?${wsParam()}`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ templateId })
      });
      if (!res.ok) throw new Error(`Erro ao aplicar template (${res.status})`);
      return await res.json();
    }
  };

  return repo;
}
