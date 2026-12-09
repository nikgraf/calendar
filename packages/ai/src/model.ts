import { Schema } from 'effect';
/**
 * Why a model can or cannot run, so the UI can say what is missing instead
 * of hiding the entry point.
 */
export type ModelStatus =
  /** Not usable yet: a model server answers but does not list the model chosen. */
  | 'not-ready'
  /** Usable now. */
  | 'ready'
  /** Not here now: the own model is not downloaded, or the server does not answer. */
  | 'unavailable'
  /** This device cannot run the model at all. */
  | 'unsupported';

/**
 * The seam every AI feature talks to: the Assistant's own model (llama.rn
 * on the iPhone, `llama-server` on the Mac), a model server the user chose,
 * or the deterministic fixture. Nothing here imports platform code, so the
 * features built on top stay testable with a fake.
 */
export interface LanguageModel {
  /**
   * Generates JSON matching `jsonSchema`. Implementations use guided
   * generation where available; callers must still validate, because a
   * schema-shaped response can be semantically wrong.
   */
  readonly generateJson: (request: {
    readonly jsonSchema: unknown;
    readonly prompt: string;
    /**
     * Let a model that can reason first do so, where the provider asks
     * it either way (a served model, otherwise asked without thinking).
     * Find a time sets it: its sentences read far better with thinking
     * (`docs/decisions.md` → AI). The Assistant's own model ignores it.
     */
    readonly think?: boolean | undefined;
  }) => Promise<unknown>;
  /**
   * Whether a model can actually run here, and if not, why — so callers
   * can explain the gap instead of silently dropping AI entry points.
   */
  readonly status: () => Promise<ModelStatus>;
}

/** No model can run here; callers explain the gap instead of hiding the entry point. */
export class ModelUnavailableError extends Schema.TaggedError<
  ModelUnavailableError,
  { readonly brand: unique symbol }
>()('ModelUnavailableError', {
  message: Schema.String,
}) {}
