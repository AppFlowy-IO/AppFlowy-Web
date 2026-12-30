import { Log } from '@/utils/log';

/** A choice of what a widget shows, for which a view has to be made first. */
export interface WidgetViewChoice {
  /** Two choices of a widget with the same key ask for the same view. */
  key: string;
  /** Make the view. `null` if the widget is to show a view that exists already. */
  create: () => Promise<string | null>;
  /** Show it in the widget. False if the widget is gone, or was changed in another way meanwhile. */
  show: (createdId: string | null) => boolean;
  /** Delete the view that was made, because the widget does not show it. */
  discard: (createdId: string) => Promise<void>;
  fail: (error: unknown) => void;
}

/**
 * What was chosen last for each widget. A view takes a while to be made, and people go on
 * choosing meanwhile: an older choice never replaces a newer one, and nobody has to hear that
 * it failed. A widget is named by an id that no other dashboard uses.
 */
export class WidgetViewChoices {
  private readonly newest = new Map<string, WidgetViewChoice | { key?: undefined }>();

  private readonly requests = new Map<string, Promise<string | undefined>>();

  /** The views that are being made, by widget. */
  private readonly running = new Map<string, number>();

  /** Whether a view is being made for the widget, up to the moment when the widget shows it. */
  isRunning(widgetId: string): boolean {
    return this.running.has(widgetId);
  }

  /** Count `work`, which makes a view for the widget, as running. `choose` does it on its own. */
  async track<T>(widgetId: string, work: Promise<T>): Promise<T> {
    this.running.set(widgetId, (this.running.get(widgetId) ?? 0) + 1);
    try {
      return await work;
    } finally {
      const left = (this.running.get(widgetId) ?? 0) - 1;

      if (left > 0) this.running.set(widgetId, left);
      else this.running.delete(widgetId);
    }
  }

  /** Note a choice that needs no new view. The result tells whether it is still the newest one. */
  note(widgetId: string): () => boolean {
    const choice = {};

    this.newest.set(widgetId, choice);
    return () => this.newest.get(widgetId) === choice;
  }

  /**
   * Make the view of a choice and show it, unless something else is chosen until then. A view that is
   * on its way already, from the same choice before, is used instead of another one. Resolves to the
   * view that was made, if the widget shows it.
   */
  choose(widgetId: string, choice: WidgetViewChoice): Promise<string | undefined> {
    const requestKey = JSON.stringify([widgetId, choice.key]);
    const running = this.requests.get(requestKey);

    this.newest.set(widgetId, choice);
    if (running) return running;
    const shown = this.track(
      widgetId,
      this.run(widgetId, choice, () => this.requests.delete(requestKey))
    );

    this.requests.set(requestKey, shown);
    return shown;
  }

  private async run(widgetId: string, choice: WidgetViewChoice, onAnswer: () => void): Promise<string | undefined> {
    let served: WidgetViewChoice | undefined;

    try {
      const createdId = await choice.create().finally(onAnswer);
      let isShown = false;

      served = this.takeNewest(widgetId, choice.key);
      try {
        isShown = served?.show(createdId) ?? false;
      } finally {
        if (!isShown && createdId) await choice.discard(createdId);
      }

      return isShown && createdId ? createdId : undefined;
    } catch (error) {
      served ??= this.takeNewest(widgetId, choice.key);
      if (served) served.fail(error);
      else Log.warn('[Dashboard] could not make a widget view, but another one was chosen since', error);
      return undefined;
    }
  }

  /**
   * The newest choice, if the request with this key serves it: the person may have come back to the
   * same view. A served choice is forgotten, because it holds on to the dashboard it was made in.
   */
  private takeNewest(widgetId: string, key: string): WidgetViewChoice | undefined {
    const newest = this.newest.get(widgetId);

    if (newest?.key === undefined || newest.key !== key) return undefined;
    this.newest.delete(widgetId);
    return newest;
  }
}
