import { Loader2, NotebookPen, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const MIGRATION = "20261127090000_recipe_notes.sql";
const MAX_LENGTH = 1000;

export interface RecipeNote {
  id: string;
  recipe_ref: string;
  body: string;
  created_by: string | null;
  created_at: string;
}

/** The table not existing yet: the app deploys before the migration is run. */
function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /could not find the table|does not exist|schema cache/i.test(error.message ?? "")
  );
}

/**
 * Notes for one or more recipes, newest first, kept fresh after a change.
 *
 * Read straight from the table rather than through the store: notes are only
 * wanted on the screen showing the dish, and loading every note for every
 * recipe at sign-in would be paying for the whole notebook to read one page.
 */
function useRecipeNotes(recipeRefs: string[]) {
  const { household } = useAuth();
  const householdId = household?.id;
  const key = recipeRefs.join(",");
  const [notes, setNotes] = useState<RecipeNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    if (!householdId || !key) {
      setNotes([]);
      setLoading(false);
      return;
    }
    const { data, error } = await supabase
      .from("recipe_notes")
      .select("id, recipe_ref, body, created_by, created_at")
      .eq("household_id", householdId)
      .in("recipe_ref", key.split(","))
      .order("created_at", { ascending: false });
    setLoading(false);
    if (error) {
      if (isMissingTable(error)) setMissing(true);
      else toast.error(`Could not load the notes: ${error.message}`);
      return;
    }
    setMissing(false);
    setNotes(data ?? []);
  }, [householdId, key]);

  useEffect(() => {
    void load();
  }, [load]);

  return { notes, loading, missing, reload: load, householdId };
}

function whenWritten(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * The notes section of a recipe: what to watch for next time it is cooked.
 *
 * Sits above the ingredients on purpose — "use half the chilli" is only
 * useful if it is read before the chilli goes in.
 */
export function RecipeNotes({ recipeRef, title }: { recipeRef: string; title: string }) {
  const { user } = useAuth();
  const { state } = useStore();
  const { notes, loading, missing, reload, householdId } = useRecipeNotes([recipeRef]);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const nameOf = (id: string | null) =>
    id === user?.id ? "You" : (state.people.find((p) => p.id === id)?.name ?? "Someone");

  const add = async () => {
    const body = draft.trim();
    if (!body || !householdId || !user) return;
    setSaving(true);
    const { error } = await supabase
      .from("recipe_notes")
      .insert({ household_id: householdId, recipe_ref: recipeRef, body, created_by: user.id });
    setSaving(false);
    if (error) {
      toast.error(
        isMissingTable(error)
          ? `Notes need a database update first — run ${MIGRATION} in Supabase.`
          : `Could not save the note: ${error.message}`,
      );
      return;
    }
    setDraft("");
    toast.success(`Note added to ${title}`);
    void reload();
  };

  const remove = async (note: RecipeNote) => {
    const { error } = await supabase.from("recipe_notes").delete().eq("id", note.id);
    if (error) {
      toast.error(`Could not remove the note: ${error.message}`);
      return;
    }
    void reload();
    toast("Note removed", {
      action: {
        label: "Undo",
        onClick: () =>
          void supabase
            .from("recipe_notes")
            .insert({
              household_id: householdId!,
              recipe_ref: recipeRef,
              body: note.body,
              created_by: user!.id,
            })
            .then(() => reload()),
      },
    });
  };

  if (missing) {
    return (
      <p className="rounded-2xl border border-dashed border-border px-4 py-3 text-xs text-muted-foreground">
        Notes are ready but the database has not been updated yet. Run{" "}
        <span className="font-mono">{MIGRATION}</span> in the Supabase SQL editor.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading notes…
        </p>
      ) : notes.length ? (
        <ul className="space-y-2">
          {notes.map((note) => (
            <li
              key={note.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-2xl bg-amber-100/70 px-4 py-3 text-amber-950 dark:bg-amber-900/30 dark:text-amber-100"
            >
              <div className="min-w-0">
                <p className="whitespace-pre-wrap break-words text-sm">{note.body}</p>
                <p className="mt-1 text-xs opacity-70">
                  {nameOf(note.created_by)} · {whenWritten(note.created_at)}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 rounded-full"
                aria-label="Remove note"
                onClick={() => void remove(note)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          No notes yet. Add one after cooking — what to change or watch for next time.
        </p>
      )}

      <div className="rounded-2xl bg-surface-2 p-3">
        <Textarea
          value={draft}
          maxLength={MAX_LENGTH}
          rows={2}
          placeholder="e.g. Half the chilli — too hot last time. Soak dal 2 hours before."
          aria-label={`New note for ${title}`}
          onChange={(e) => setDraft(e.target.value)}
          className="resize-none bg-background"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <span
            className={cn(
              "text-xs text-muted-foreground",
              draft.length > MAX_LENGTH - 100 && "text-destructive",
            )}
          >
            {draft.length ? `${draft.length}/${MAX_LENGTH}` : "Everyone in the house sees notes"}
          </span>
          <Button
            size="sm"
            className="rounded-full"
            disabled={!draft.trim() || saving}
            onClick={() => void add()}
          >
            {saving ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <NotebookPen className="mr-1 h-4 w-4" />
            )}
            Add note
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Tonight's notes on the home page, read-only, so a warning from last time is
 * seen before cooking starts rather than after opening the recipe.
 */
export function TonightNotes({ recipes }: { recipes: { id: string; title: string }[] }) {
  const { user } = useAuth();
  const { state } = useStore();
  const { notes, missing } = useRecipeNotes(recipes.map((r) => r.id));
  if (missing || !notes.length) return null;
  const nameOf = (id: string | null) =>
    id === user?.id ? "You" : (state.people.find((p) => p.id === id)?.name ?? "Someone");

  return (
    <section className="surface-card p-4">
      <h3 className="flex items-center gap-2 font-bold">
        <NotebookPen className="h-4 w-4 text-primary" /> Notes from last time
      </h3>
      <ul className="mt-3 space-y-2">
        {notes.slice(0, 5).map((note) => (
          <li
            key={note.id}
            className="rounded-2xl bg-amber-100/70 px-4 py-3 text-amber-950 dark:bg-amber-900/30 dark:text-amber-100"
          >
            {recipes.length > 1 ? (
              <p className="text-xs font-bold uppercase tracking-wide opacity-70">
                {recipes.find((r) => r.id === note.recipe_ref)?.title}
              </p>
            ) : null}
            <p className="whitespace-pre-wrap break-words text-sm">{note.body}</p>
            <p className="mt-1 text-xs opacity-70">
              {nameOf(note.created_by)} · {whenWritten(note.created_at)}
            </p>
          </li>
        ))}
      </ul>
      {notes.length > 5 ? (
        <p className="mt-2 text-xs text-muted-foreground">
          +{notes.length - 5} more — open the recipe to see them all.
        </p>
      ) : null}
    </section>
  );
}
