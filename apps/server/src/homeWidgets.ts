import {
  HomeWidget,
  HomeWidgetContent,
  HomeWidgetError,
  HomeWidgetId,
  type HomeWidgetListResult,
  type ServerSettingsError,
  ThreadId,
} from "@supaterm/contracts";
import * as NodeSqliteClient from "@supaterm/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as ServerSettings from "./serverSettings.ts";

const MAX_HOME_WIDGETS = 24;

export class HomeWidgetService extends Context.Service<
  HomeWidgetService,
  {
    readonly list: () => Effect.Effect<HomeWidgetListResult, HomeWidgetError>;
    readonly subscribeList: () => Stream.Stream<HomeWidgetListResult, HomeWidgetError>;
    readonly set: (input: {
      readonly id?: HomeWidgetId | undefined;
      readonly content: HomeWidgetContent;
      readonly threadId?: ThreadId | undefined;
    }) => Effect.Effect<HomeWidget, HomeWidgetError>;
    readonly delete: (
      id: HomeWidgetId,
    ) => Effect.Effect<{ readonly id: HomeWidgetId }, HomeWidgetError>;
  }
>()("supaterm/homeWidgets/HomeWidgetService") {}

const Row = Schema.Struct({
  id: HomeWidgetId,
  title: Schema.String,
  elements: Schema.fromJsonString(HomeWidgetContent.fields.elements),
  threadId: Schema.NullOr(ThreadId),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const encodeTitle = Schema.encodeEffect(Schema.fromJsonString(HomeWidgetContent.fields.title));
const encodeElements = Schema.encodeEffect(
  Schema.fromJsonString(HomeWidgetContent.fields.elements),
);

const toWidget = (row: typeof Row.Type): HomeWidget => ({
  id: row.id,
  title: row.title,
  elements: row.elements,
  ...(row.threadId === null ? {} : { threadId: row.threadId }),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const nextUpdatedAt = (previous: string, now: string): string => {
  if (now > previous) return now;
  return DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(previous), { milliseconds: 1 }));
};

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const settingsError = (cause: ServerSettingsError) =>
    new HomeWidgetError({ message: "Could not read Home Screen widget settings.", cause });
  const whenEnabled = <A>(operation: Effect.Effect<A, HomeWidgetError>) =>
    settings
      .withSettingsSnapshot(({ homeWidgetsEnabled }) =>
        homeWidgetsEnabled
          ? operation
          : Effect.fail(
              new HomeWidgetError({ message: "Custom Home Screen widgets are off in Labs." }),
            ),
      )
      .pipe(
        Effect.mapError((error) =>
          error._tag === "HomeWidgetError" ? error : settingsError(error),
        ),
      );
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.sliding<void>(1);
  const notifyChanged = PubSub.publish(changes, undefined).pipe(Effect.asVoid);

  const readWidgets = Effect.gen(function* () {
    const rows = yield* sql`
      SELECT widget_id AS "id", title, elements_json AS "elements", thread_id AS "threadId",
        created_at AS "createdAt", updated_at AS "updatedAt"
      FROM home_widgets
      ORDER BY updated_at DESC
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError(
        (cause) => new HomeWidgetError({ message: "Could not read Home Screen widgets.", cause }),
      ),
    );
    const widgets = yield* decodeRows(rows).pipe(
      Effect.mapError(
        (cause) =>
          new HomeWidgetError({ message: "Stored Home Screen widgets are unreadable.", cause }),
      ),
    );
    return { widgets: widgets.map(toWidget) };
  });

  const savedWidgets = Stream.unwrap(
    Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(changes);
      return Stream.concat(
        Stream.fromEffect(readWidgets),
        Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => readWidgets)),
      );
    }),
  );

  const subscribeList: HomeWidgetService["Service"]["subscribeList"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const updates = yield* settings.subscribeChanges;
        return Stream.concat(
          Stream.fromEffect(settings.getSettings.pipe(Effect.mapError(settingsError))),
          updates,
        ).pipe(
          Stream.map((current) => current.homeWidgetsEnabled),
          Stream.changes,
          Stream.switchMap((enabled) => (enabled ? savedWidgets : Stream.succeed({ widgets: [] }))),
        );
      }),
    );

  const set: HomeWidgetService["Service"]["set"] = Effect.fn("HomeWidgetService.set")(function* ({
    id,
    content,
    threadId,
  }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const elementsJson = yield* encodeElements(content.elements).pipe(
      Effect.mapError(
        (cause) => new HomeWidgetError({ message: "Widget content is invalid.", cause }),
      ),
    );
    const titleJson = yield* encodeTitle(content.title).pipe(
      Effect.mapError(
        (cause) => new HomeWidgetError({ message: "Widget title is invalid.", cause }),
      ),
    );
    const serialized = `{"title":${titleJson},"elements":${elementsJson}}`;
    if (new TextEncoder().encode(serialized).byteLength > 4096) {
      return yield* new HomeWidgetError({
        message: "Widget content exceeds 4 KiB. Shorten the title or elements.",
      });
    }
    const write = Effect.gen(function* () {
      if (id !== undefined) {
        const [previous] = yield* sql<{
          updatedAt: string;
          createdAt: string;
          threadId: ThreadId | null;
        }>`
          SELECT updated_at AS "updatedAt", created_at AS "createdAt", thread_id AS "threadId"
          FROM home_widgets WHERE widget_id = ${id}
        `;
        if (!previous) {
          return yield* new HomeWidgetError({
            message: "Widget missing. Call supaterm_widget_list.",
            widgetId: id,
          });
        }
        const updatedAt = nextUpdatedAt(previous.updatedAt, now);
        yield* sql`
          UPDATE home_widgets
          SET title = ${content.title}, elements_json = ${elementsJson}, updated_at = ${updatedAt}
          WHERE widget_id = ${id}
        `;
        return toWidget({ ...previous, ...content, id, updatedAt });
      }
      const counted = yield* sql<{
        count: number;
      }>`SELECT COUNT(*) AS "count" FROM home_widgets`;
      const count = counted[0]?.count ?? 0;
      if (count >= MAX_HOME_WIDGETS) {
        return yield* new HomeWidgetError({
          message: `There are already ${MAX_HOME_WIDGETS} Home Screen widgets. Update or delete one.`,
        });
      }
      const created = HomeWidgetId.make(`home-widget:${yield* random.uuidV4()}`);
      yield* sql`
          INSERT INTO home_widgets (widget_id, title, elements_json, thread_id, created_at, updated_at)
          VALUES (${created}, ${content.title}, ${elementsJson}, ${threadId ?? null}, ${now}, ${now})
        `;
      return toWidget({
        ...content,
        id: created,
        threadId: threadId ?? null,
        createdAt: now,
        updatedAt: now,
      });
    });
    return yield* sql.withTransaction(write).pipe(
      Effect.catchIf(
        (error) => error._tag !== "HomeWidgetError",
        (cause) =>
          Effect.fail(
            new HomeWidgetError({ message: "Could not save the Home Screen widget.", cause }),
          ),
      ),
      Effect.tap(() => notifyChanged),
      Effect.uninterruptible,
    );
  }, whenEnabled);

  const remove: HomeWidgetService["Service"]["delete"] = Effect.fn("HomeWidgetService.delete")(
    function* (id) {
      const deleted = yield* sql<{ id: string }>`
        DELETE FROM home_widgets WHERE widget_id = ${id} RETURNING widget_id AS "id"
      `.pipe(
        Effect.mapError(
          (cause) =>
            new HomeWidgetError({
              message: "Could not delete the Home Screen widget.",
              widgetId: id,
              cause,
            }),
        ),
        Effect.tap((rows) => (rows.length === 0 ? Effect.void : notifyChanged)),
        Effect.uninterruptible,
      );
      if (deleted.length === 0) {
        return yield* new HomeWidgetError({
          message: `No Home Screen widget has id ${id}.`,
          widgetId: id,
        });
      }
      return { id };
    },
    whenEnabled,
  );

  return HomeWidgetService.of({
    list: Effect.fn("HomeWidgetService.list")(() => whenEnabled(readWidgets)),
    subscribeList,
    set,
    delete: remove,
  });
});

export const layer = Layer.effect(HomeWidgetService, make);
