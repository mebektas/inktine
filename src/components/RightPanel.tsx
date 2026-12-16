import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { DocumentStore } from "../core/documentStore";
import type { EditorSessionStore } from "../core/editorSessionStore";
import {
  computeNoteStats,
  extractMarkdownOutline,
  isValidFrontmatterKey,
  parseFrontmatter,
  removeFrontmatterProperty,
  upsertFrontmatterProperty,
  type FrontmatterProperty,
  type FrontmatterValueKind,
} from "../core/noteInspector";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  PlusIcon,
} from "./Icons";

export interface RightPanelProps {
  activeFilePath: string | null;
  documentStore: DocumentStore;
  editorSessionStore: EditorSessionStore;
  onChangeContent: (relativePath: string, nextContent: string) => void;
}

function formatModifiedTime(mtimeMs: number | null): string {
  if (mtimeMs === null || !Number.isFinite(mtimeMs)) {
    return "Not saved yet";
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(mtimeMs));
  } catch {
    return new Date(mtimeMs).toLocaleString();
  }
}

interface PropertyEditorRowProps {
  property: FrontmatterProperty;
  disabled: boolean;
  onUpdate: (
    key: string,
    kind: FrontmatterValueKind,
    value: string | number | boolean | string[],
  ) => void;
  onRemove: (key: string) => void;
}

function PropertyEditorRow({
  property,
  disabled,
  onUpdate,
  onRemove,
}: PropertyEditorRowProps) {
  const [scalarDraft, setScalarDraft] = useState(() =>
    property.kind === "text" || property.kind === "number"
      ? String(property.value)
      : "",
  );
  const [newListItem, setNewListItem] = useState("");
  const [editingChipIdx, setEditingChipIdx] = useState<number | null>(null);
  const [chipDraft, setChipDraft] = useState("");
  const skipBlurCommitRef = useRef(false);
  const skipChipBlurRef = useRef(false);

  useEffect(() => {
    if (property.kind === "text" || property.kind === "number") {
      setScalarDraft(String(property.value));
    }
  }, [property.kind, property.value]);

  const commitScalar = () => {
    if (skipBlurCommitRef.current) {
      skipBlurCommitRef.current = false;
      return;
    }
    if (disabled) {
      return;
    }
    if (property.kind === "number") {
      const parsed = Number(scalarDraft.trim());
      if (Number.isFinite(parsed)) {
        if (parsed !== property.value) {
          onUpdate(property.key, "number", parsed);
        }
      } else {
        setScalarDraft(String(property.value));
      }
      return;
    }
    if (property.kind === "text" && scalarDraft !== property.value) {
      onUpdate(property.key, "text", scalarDraft);
    }
  };

  const listItems =
    property.kind === "list" && Array.isArray(property.value)
      ? property.value
      : [];

  const handleAddListItem = () => {
    const incoming = newListItem
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (incoming.length === 0) {
      return;
    }
    onUpdate(property.key, "list", [...listItems, ...incoming]);
    setNewListItem("");
  };

  const commitChipEdit = (idx: number) => {
    if (skipChipBlurRef.current) {
      skipChipBlurRef.current = false;
      setEditingChipIdx(null);
      return;
    }
    const clean = chipDraft.trim();
    setEditingChipIdx(null);
    if (idx < 0 || idx >= listItems.length) {
      return;
    }
    if (!clean) {
      onUpdate(
        property.key,
        "list",
        listItems.filter((_, i) => i !== idx),
      );
      return;
    }
    if (clean !== listItems[idx]) {
      const next = [...listItems];
      next[idx] = clean;
      onUpdate(property.key, "list", next);
    }
  };

  return (
    <div className="inspector-prop-row">
      <div className="inspector-prop-head">
        <span className="inspector-prop-key" title={property.key}>
          {property.key}
        </span>
        <button
          type="button"
          className="inspector-icon-btn inspector-prop-remove"
          aria-label={`Remove property ${property.key}`}
          title={`Remove ${property.key}`}
          disabled={disabled}
          onClick={() => onRemove(property.key)}
        >
          <CloseIcon />
        </button>
      </div>

      {property.kind === "boolean" && (
        <label className="inspector-prop-bool">
          <input
            type="checkbox"
            checked={Boolean(property.value)}
            disabled={disabled}
            onChange={(e) => onUpdate(property.key, "boolean", e.target.checked)}
          />
          <span>{property.value ? "true" : "false"}</span>
        </label>
      )}

      {(property.kind === "text" || property.kind === "number") && (
        <input
          type={property.kind === "number" ? "number" : "text"}
          className="inspector-prop-input"
          value={scalarDraft}
          disabled={disabled}
          aria-label={`Value for ${property.key}`}
          onChange={(e) => setScalarDraft(e.target.value)}
          onBlur={commitScalar}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              skipBlurCommitRef.current = true;
              setScalarDraft(String(property.value));
              e.currentTarget.blur();
            }
          }}
        />
      )}

      {property.kind === "list" && (
        <div className="inspector-prop-list">
          {listItems.length > 0 && (
            <div className="inspector-prop-chips">
              {listItems.map((item, idx) =>
                editingChipIdx === idx ? (
                  <input
                    key={`edit-${idx}`}
                    type="text"
                    className="inspector-prop-input inspector-prop-chip-edit"
                    aria-label={`Edit item ${item} in ${property.key}`}
                    value={chipDraft}
                    disabled={disabled}
                    autoFocus
                    onChange={(e) => setChipDraft(e.target.value)}
                    onBlur={() => commitChipEdit(idx)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.currentTarget.blur();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        skipChipBlurRef.current = true;
                        setEditingChipIdx(null);
                      }
                    }}
                  />
                ) : (
                  <span key={`${item}-${idx}`} className="inspector-prop-chip">
                    <button
                      type="button"
                      className="inspector-prop-chip-btn"
                      title="Click to edit"
                      disabled={disabled}
                      onClick={() => {
                        setEditingChipIdx(idx);
                        setChipDraft(item);
                      }}
                    >
                      {item}
                    </button>
                    <button
                      type="button"
                      className="inspector-prop-chip-del"
                      aria-label={`Remove ${item} from ${property.key}`}
                      disabled={disabled}
                      onClick={() => {
                        const next = listItems.filter((_, i) => i !== idx);
                        onUpdate(property.key, "list", next);
                      }}
                    >
                      <CloseIcon />
                    </button>
                  </span>
                ),
              )}
            </div>
          )}
          <input
            type="text"
            className="inspector-prop-input inspector-prop-list-input"
            placeholder="Add item and press Enter"
            aria-label={`Add item to ${property.key}`}
            value={newListItem}
            disabled={disabled}
            onChange={(e) => setNewListItem(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddListItem();
              } else if (e.key === "Escape") {
                setNewListItem("");
                e.currentTarget.blur();
              }
            }}
          />
        </div>
      )}
    </div>
  );
}

export function RightPanel({
  activeFilePath,
  documentStore,
  editorSessionStore,
  onChangeContent,
}: RightPanelProps) {
  const doc = useSyncExternalStore(documentStore.subscribe, () =>
    activeFilePath ? documentStore.get(activeFilePath) : undefined,
  );

  const [openSections, setOpenSections] = useState({
    outline: true,
    properties: true,
    info: true,
  });
  const [addingProperty, setAddingProperty] = useState(false);
  const [newPropKey, setNewPropKey] = useState("");
  const [newPropKind, setNewPropKind] = useState<FrontmatterValueKind>("text");
  const [newPropValue, setNewPropValue] = useState("");
  const [newPropBool, setNewPropBool] = useState(false);
  const [propFormError, setPropFormError] = useState<string | null>(null);

  useEffect(() => {
    setAddingProperty(false);
    setNewPropKey("");
    setNewPropValue("");
    setNewPropBool(false);
    setPropFormError(null);
  }, [activeFilePath]);

  const content = doc?.content ?? "";
  const frontmatter = useMemo(() => parseFrontmatter(content), [content]);
  const outline = useMemo(
    () => extractMarkdownOutline(content, frontmatter),
    [content, frontmatter],
  );
  const stats = useMemo(
    () => computeNoteStats(content, frontmatter),
    [content, frontmatter],
  );

  const commitContent = useCallback(
    (nextContent: string) => {
      if (!doc || doc.loadFailed || nextContent === doc.content) {
        return;
      }
      const applied = editorSessionStore.applyEdit(
        doc.relativePath,
        nextContent,
      );
      if (!applied) {
        onChangeContent(doc.relativePath, nextContent);
      }
    },
    [doc, editorSessionStore, onChangeContent],
  );

  const handleUpdateProperty = useCallback(
    (
      key: string,
      kind: FrontmatterValueKind,
      value: string | number | boolean | string[],
    ) => {
      if (!doc) {
        return;
      }
      const next = upsertFrontmatterProperty(doc.content, key, kind, value);
      commitContent(next);
    },
    [commitContent, doc],
  );

  const handleRemoveProperty = useCallback(
    (key: string) => {
      if (!doc) {
        return;
      }
      const next = removeFrontmatterProperty(doc.content, key);
      commitContent(next);
    },
    [commitContent, doc],
  );

  const handleAddPropertySubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!doc) {
      return;
    }
    const trimmedKey = newPropKey.trim();
    if (!isValidFrontmatterKey(trimmedKey)) {
      setPropFormError("Use letters, numbers, '-' or '_' only.");
      return;
    }
    if (frontmatter.properties.some((p) => p.key === trimmedKey)) {
      setPropFormError(`"${trimmedKey}" already exists.`);
      return;
    }

    let resolvedValue: string | number | boolean | string[] = newPropValue;
    if (newPropKind === "boolean") {
      resolvedValue = newPropBool;
    } else if (newPropKind === "number") {
      const parsed = Number(newPropValue.trim() || "0");
      if (!Number.isFinite(parsed)) {
        setPropFormError("Enter a valid number.");
        return;
      }
      resolvedValue = parsed;
    } else if (newPropKind === "list") {
      resolvedValue = newPropValue
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }

    const next = upsertFrontmatterProperty(
      doc.content,
      trimmedKey,
      newPropKind,
      resolvedValue,
    );
    commitContent(next);
    setAddingProperty(false);
    setNewPropKey("");
    setNewPropValue("");
    setNewPropBool(false);
    setPropFormError(null);
  };

  if (!activeFilePath) {
    return (
      <div className="inspector-pane" aria-label="Inspector Panel">
        <div className="inspector-empty">
          Open a note to inspect its outline, properties, and stats.
        </div>
      </div>
    );
  }

  if (!doc || doc.isLoading) {
    return (
      <div className="inspector-pane" aria-label="Inspector Panel">
        <div className="inspector-empty">Loading note details...</div>
      </div>
    );
  }

  return (
    <div className="inspector-pane" aria-label="Inspector Panel">
      <div className="inspector-scroll">
        {/* Outline Section */}
        <section className="inspector-section" aria-label="Outline">
          <div className="inspector-section-header">
            <button
              type="button"
              className="inspector-section-toggle"
              aria-expanded={openSections.outline}
              onClick={() =>
                setOpenSections((prev) => ({ ...prev, outline: !prev.outline }))
              }
            >
              {openSections.outline ? (
                <ChevronDownIcon className="inspector-chevron" />
              ) : (
                <ChevronRightIcon className="inspector-chevron" />
              )}
              <span className="inspector-section-title">Outline</span>
              <span className="inspector-count">{outline.length}</span>
            </button>
          </div>

          {openSections.outline && (
            <div className="inspector-section-body">
              {outline.length === 0 ? (
                <div className="inspector-muted-note">
                  No headings in this note.
                </div>
              ) : (
                <div className="inspector-outline-list" role="list">
                  {outline.map((heading) => (
                    <button
                      key={`${heading.lineNumber}:${heading.offset}`}
                      type="button"
                      role="listitem"
                      className={`inspector-outline-item is-level-${heading.level}`}
                      title={`Line ${heading.lineNumber}: ${heading.text}`}
                      onClick={() => {
                        editorSessionStore.revealOffset(
                          doc.relativePath,
                          heading.offset,
                        );
                      }}
                    >
                      <span className="inspector-outline-text">
                        {heading.text}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Properties (Frontmatter) Section */}
        <section className="inspector-section" aria-label="Properties">
          <div className="inspector-section-header">
            <button
              type="button"
              className="inspector-section-toggle"
              aria-expanded={openSections.properties}
              onClick={() =>
                setOpenSections((prev) => ({
                  ...prev,
                  properties: !prev.properties,
                }))
              }
            >
              {openSections.properties ? (
                <ChevronDownIcon className="inspector-chevron" />
              ) : (
                <ChevronRightIcon className="inspector-chevron" />
              )}
              <span className="inspector-section-title">Properties</span>
              <span className="inspector-count">
                {frontmatter.properties.length}
              </span>
            </button>
            <button
              type="button"
              className="inspector-icon-btn"
              aria-label="Add property"
              title="Add property"
              disabled={doc.loadFailed}
              onClick={() => {
                setOpenSections((prev) => ({ ...prev, properties: true }));
                setAddingProperty((prev) => !prev);
                setPropFormError(null);
              }}
            >
              <PlusIcon />
            </button>
          </div>

          {openSections.properties && (
            <div className="inspector-section-body">
              {addingProperty && (
                <form
                  className="inspector-prop-form"
                  onSubmit={handleAddPropertySubmit}
                >
                  <div className="inspector-prop-form-row">
                    <input
                      type="text"
                      className="inspector-prop-input"
                      placeholder="Property key"
                      aria-label="Property key"
                      value={newPropKey}
                      onChange={(e) => {
                        setNewPropKey(e.target.value);
                        if (propFormError) {
                          setPropFormError(null);
                        }
                      }}
                      autoFocus
                    />
                    <select
                      className="inspector-prop-select"
                      aria-label="Property type"
                      value={newPropKind}
                      onChange={(e) => {
                        setNewPropKind(e.target.value as FrontmatterValueKind);
                        setNewPropValue("");
                        setPropFormError(null);
                      }}
                    >
                      <option value="text">Text</option>
                      <option value="list">List</option>
                      <option value="number">Number</option>
                      <option value="boolean">Checkbox</option>
                    </select>
                  </div>

                  {newPropKind === "boolean" ? (
                    <label className="inspector-prop-bool">
                      <input
                        type="checkbox"
                        checked={newPropBool}
                        onChange={(e) => setNewPropBool(e.target.checked)}
                      />
                      <span>{newPropBool ? "true" : "false"}</span>
                    </label>
                  ) : (
                    <input
                      type={newPropKind === "number" ? "number" : "text"}
                      className="inspector-prop-input"
                      placeholder={
                        newPropKind === "list"
                          ? "tag1, tag2"
                          : newPropKind === "number"
                            ? "0"
                            : "Value"
                      }
                      aria-label="Property value"
                      value={newPropValue}
                      onChange={(e) => setNewPropValue(e.target.value)}
                    />
                  )}

                  {propFormError && (
                    <div className="inspector-prop-error" role="alert">
                      {propFormError}
                    </div>
                  )}

                  <div className="inspector-prop-form-actions">
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => {
                        setAddingProperty(false);
                        setPropFormError(null);
                      }}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn btn-xs btn-primary">
                      Add
                    </button>
                  </div>
                </form>
              )}

              {frontmatter.properties.length === 0 && !addingProperty ? (
                <div className="inspector-muted-note">
                  No frontmatter properties.
                </div>
              ) : (
                <div className="inspector-prop-rows">
                  {frontmatter.properties.map((prop) => (
                    <PropertyEditorRow
                      key={`${prop.key}:${prop.startLine}`}
                      property={prop}
                      disabled={doc.loadFailed}
                      onUpdate={handleUpdateProperty}
                      onRemove={handleRemoveProperty}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Stats & File Metadata Section */}
        <section className="inspector-section" aria-label="Document Info">
          <div className="inspector-section-header">
            <button
              type="button"
              className="inspector-section-toggle"
              aria-expanded={openSections.info}
              onClick={() =>
                setOpenSections((prev) => ({ ...prev, info: !prev.info }))
              }
            >
              {openSections.info ? (
                <ChevronDownIcon className="inspector-chevron" />
              ) : (
                <ChevronRightIcon className="inspector-chevron" />
              )}
              <span className="inspector-section-title">Stats & Info</span>
            </button>
          </div>

          {openSections.info && (
            <div className="inspector-section-body">
              <div className="inspector-stats-grid">
                <div className="inspector-stat-card">
                  <span className="inspector-stat-value">
                    {stats.words.toLocaleString()}
                  </span>
                  <span className="inspector-stat-label">Words</span>
                </div>
                <div
                  className="inspector-stat-card"
                  title={`${stats.charactersNoSpaces.toLocaleString()} characters without spaces`}
                >
                  <span className="inspector-stat-value">
                    {stats.characters.toLocaleString()}
                  </span>
                  <span className="inspector-stat-label">Characters</span>
                </div>
                <div className="inspector-stat-card">
                  <span className="inspector-stat-value">
                    {stats.lines.toLocaleString()}
                  </span>
                  <span className="inspector-stat-label">Lines</span>
                </div>
                <div className="inspector-stat-card">
                  <span className="inspector-stat-value">
                    {stats.readingMinutes === 0
                      ? "0 min"
                      : `${stats.readingMinutes} min`}
                  </span>
                  <span className="inspector-stat-label">Read time</span>
                </div>
              </div>

              <div className="inspector-meta-list">
                <div className="inspector-meta-row">
                  <span className="inspector-meta-label">No spaces</span>
                  <span className="inspector-meta-value">
                    {stats.charactersNoSpaces.toLocaleString()} chars
                  </span>
                </div>
                <div className="inspector-meta-row">
                  <span className="inspector-meta-label">Path</span>
                  <span
                    className="inspector-meta-value is-mono"
                    title={doc.relativePath}
                  >
                    {doc.relativePath}
                  </span>
                </div>
                <div className="inspector-meta-row">
                  <span className="inspector-meta-label">Modified</span>
                  <span className="inspector-meta-value">
                    {formatModifiedTime(doc.lastKnownMtime)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
