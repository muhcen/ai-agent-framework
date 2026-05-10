export type ProjectContext = {
  projectId: string;
  name: string;
  rootPath: string;
  branch: string | null;
  isGitRepo: boolean;
  workspaceStatus: "clean" | "dirty" | "unknown";
  lastUpdatedAt: string | null;
};

export type ProjectFileNode = {
  name: string;
  kind: "file" | "folder";
  path: string;
  children?: ProjectFileNode[];
};
