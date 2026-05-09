import { asc, eq } from "drizzle-orm";
import { getDb } from "./client.js";
import { projects } from "./schema.js";

export type ProjectRow = {
  id: string;
  name: string;
  rootPath: string;
  createdAt: Date;
  updatedAt: Date;
};

export async function listProjects(): Promise<ProjectRow[]> {
  const db = getDb();
  return db.select().from(projects).orderBy(asc(projects.createdAt));
}

export async function getProjectById(projectId: string): Promise<ProjectRow | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return rows[0] ?? null;
}

export async function getProjectByRootPath(
  rootPath: string,
): Promise<ProjectRow | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(projects)
    .where(eq(projects.rootPath, rootPath))
    .limit(1);
  return rows[0] ?? null;
}

export async function createProject(input: {
  id: string;
  name: string;
  rootPath: string;
}): Promise<ProjectRow> {
  const db = getDb();
  const created = await db
    .insert(projects)
    .values({
      id: input.id,
      name: input.name,
      rootPath: input.rootPath,
    })
    .returning();
  const row = created[0];
  if (!row) throw new Error("Failed to create project");
  return row;
}

export async function ensureProject(input: {
  id: string;
  name: string;
  rootPath: string;
}): Promise<ProjectRow> {
  const existing = await getProjectById(input.id);
  if (existing) return existing;
  return createProject(input);
}
