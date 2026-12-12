import type { Role } from '../roles.ts';

/** Forum d'une formation, tel que l'API le renvoie. */

export interface ForumAuthorDto {
  id: number;
  name: string;
  role: Role;
  /** Enseignant de la formation, responsable pédagogique ou administrateur. */
  isStaff: boolean;
}

export interface ForumThreadDto {
  id: number;
  title: string;
  isPinned: boolean;
  isLocked: boolean;
  author: ForumAuthorDto;
  createdAt: string;
  lastMessageAt: string | null;
  postCount: number;
  isMine: boolean;
}

export interface ForumPostDto {
  id: number;
  threadId: number;
  parentId: number | null;
  /** Masqué pour un message supprimé par la modération. */
  author: ForumAuthorDto | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  isMine: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface ForumPageDto {
  threads: ForumThreadDto[];
  total: number;
  page: number;
  limit: number;
  canPost: boolean;
  canModerate: boolean;
}

export interface ForumThreadPageDto {
  thread: ForumThreadDto;
  posts: ForumPostDto[];
  total: number;
  page: number;
  limit: number;
  canPost: boolean;
  canModerate: boolean;
}
