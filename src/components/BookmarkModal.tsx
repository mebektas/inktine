import { useEffect, useMemo, useRef, useState } from "react";
import {
  MAX_BOOKMARK_DEPTH,
  MAX_BOOKMARK_TITLE_CHARS,
  getBookmarkGroupDepth,
  listBookmarkGroups,
} from "../core/bookmarks";
import { baseNameFromRelativePath } from "../lib/relativePath";
import type { NodeKind, VaultBookmarks } from "../types/vault";
import { CloseIcon, FileIcon, FolderIcon, NewFolderIcon } from "./Icons";

export interface BookmarkModalTarget {
  relativePath: string;
  kind: NodeKind;
  mode: "add" | "edit";
  initialTitle?: string;
  initialGroupId: string | null;
}

interface BookmarkModalProps {
  target: BookmarkModalTarget | null;
  bookmarks: VaultBookmarks;
  onCreateGroup: (title: string, parentGroupId: string | null) => string | null;
  onSave: (options: {
    relativePath: string;
    kind: NodeKind;
    title?: string;
    parentGroupId: string | null;
  }) => void;
  onRemove?: (relativePath: string) => void;
  onClose: () => void;
}

const ROOT_VALUE = "__root__";

export function BookmarkModal({
  target,
  bookmarks,
  onCreateGroup,
  onSave,
  onRemove,
  onClose,
}: BookmarkModalProps) {
  const [title, setTitle] = useState("");
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const newFolderInputRef = useRef<HTMLInputElement | null>(null);

  const groups = useMemo(() => listBookmarkGroups(bookmarks), [bookmarks]);

  useEffect(() => {
    if (!target) {
      return;
    }
    setTitle(target.initialTitle ?? "");
    setSelectedGroupId(target.initialGroupId);
    setCreatingFolder(false);
    setNewFolderName("");
    setFolderError(null);
    requestAnimationFrame(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    });
  }, [target]);

  useEffect(() => {
    if (!creatingFolder) {
      return;
    }
    requestAnimationFrame(() => {
      newFolderInputRef.current?.focus();
    });
  }, [creatingFolder]);

  useEffect(() => {
    if (!target) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (creatingFolder) {
          setCreatingFolder(false);
          setNewFolderName("");
          setFolderError(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [creatingFolder, onClose, target]);

  if (!target) {
    return null;
  }

  const defaultName = baseNameFromRelativePath(target.relativePath);
  const effectiveGroupId =
    selectedGroupId && groups.some((group) => group.id === selectedGroupId)
      ? selectedGroupId
      : null;
  const selectedDepth = getBookmarkGroupDepth(bookmarks, effectiveGroupId);
  const canCreateNestedFolder =
    selectedDepth >= 0 && selectedDepth < MAX_BOOKMARK_DEPTH;

  const handleCreateFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setFolderError("Enter a folder name.");
      return;
    }
    const parentId = canCreateNestedFolder ? effectiveGroupId : null;
    const createdId = onCreateGroup(trimmed, parentId);
    if (!createdId) {
      setFolderError("Maximum folder depth reached.");
      return;
    }
    setSelectedGroupId(createdId);
    setCreatingFolder(false);
    setNewFolderName("");
    setFolderError(null);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    onSave({
      relativePath: target.relativePath,
      kind: target.kind,
      title: title.trim() || undefined,
      parentGroupId: effectiveGroupId,
    });
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bookmark-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-card modal-card-bookmark">
        <div className="modal-header">
          <div className="modal-header-text">
            <h2 id="bookmark-modal-title" className="modal-title">
              {target.mode === "edit" ? "Edit Bookmark" : "Add Bookmark"}
            </h2>
            <p className="modal-subtitle modal-bookmark-target">
              <span className="modal-bookmark-target-icon">
                {target.kind === "folder" ? <FolderIcon /> : <FileIcon />}
              </span>
              <span className="modal-bookmark-target-path" title={target.relativePath}>
                {target.relativePath}
              </span>
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close bookmark dialog"
          >
            <CloseIcon />
          </button>
        </div>

        <form className="modal-form" onSubmit={handleSubmit}>
          <div className="modal-field">
            <label htmlFor="bookmark-title-input" className="modal-field-label">
              Name
            </label>
            <input
              ref={nameInputRef}
              id="bookmark-title-input"
              type="text"
              className="modal-text-input"
              value={title}
              maxLength={MAX_BOOKMARK_TITLE_CHARS}
              placeholder={defaultName}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="modal-field">
            <label htmlFor="bookmark-folder-select" className="modal-field-label">
              Folder
            </label>
            <div className="modal-folder-row">
              <select
                id="bookmark-folder-select"
                className="modal-select"
                value={effectiveGroupId ?? ROOT_VALUE}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedGroupId(val === ROOT_VALUE ? null : val);
                }}
              >
                <option value={ROOT_VALUE}>Bookmarks (Root)</option>
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.pathLabel}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn"
                title={
                  canCreateNestedFolder
                    ? "Create a new folder inside the selected folder"
                    : "Create a new folder at root"
                }
                onClick={() => {
                  setCreatingFolder((prev) => !prev);
                  setFolderError(null);
                }}
              >
                <NewFolderIcon />
                <span>New Folder</span>
              </button>
            </div>
          </div>

          {creatingFolder && (
            <div className="modal-new-folder-box">
              <div className="modal-new-folder-row">
                <input
                  ref={newFolderInputRef}
                  type="text"
                  className="modal-text-input"
                  value={newFolderName}
                  maxLength={MAX_BOOKMARK_TITLE_CHARS}
                  placeholder={
                    effectiveGroupId && canCreateNestedFolder
                      ? "New subfolder name..."
                      : "New folder name..."
                  }
                  aria-label="New bookmark folder name"
                  onChange={(e) => {
                    setNewFolderName(e.target.value);
                    setFolderError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      handleCreateFolder();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleCreateFolder}
                >
                  Create
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setCreatingFolder(false);
                    setNewFolderName("");
                    setFolderError(null);
                  }}
                >
                  Cancel
                </button>
              </div>
              {folderError && (
                <div className="modal-field-error" role="alert">
                  {folderError}
                </div>
              )}
            </div>
          )}

          <div className="modal-footer modal-footer-split">
            <div>
              {target.mode === "edit" && onRemove && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    onRemove(target.relativePath);
                    onClose();
                  }}
                >
                  Remove
                </button>
              )}
            </div>
            <div className="modal-footer-actions">
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                {target.mode === "edit" ? "Save" : "Add Bookmark"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
