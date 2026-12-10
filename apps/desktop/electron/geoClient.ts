import { readFileSync } from 'node:fs';
import { GeoClient, geoClientFrom, type GeoClientShape, makeFakeGeoClient } from '@calendar/geo';
import { Layer, Schema } from 'effect';
import { helperTransport } from './helperProcess.ts';

/** The fixture file's shape: the fake's `FakePlace`s. */
const GeoFixture = Schema.Struct({
  places: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        address: Schema.optional(Schema.String),
        lat: Schema.Finite,
        lng: Schema.Finite,
        misspellings: Schema.optional(Schema.Array(Schema.String)),
        name: Schema.optional(Schema.String),
        subtitle: Schema.optional(Schema.String),
        title: Schema.String,
      }),
    ),
  ),
});

/**
 * CALENDAR_GEO=fixture: the e2e harness hands the app a JSON list of
 * places and the in-memory fake serves search, resolve and a constant map
 * image — deterministic and offline, no MapKit or network involved.
 */
const fixtureClient = (): GeoClientShape | undefined => {
  const path = process.env['CALENDAR_GEO_FIXTURE'];
  if (process.env['CALENDAR_GEO'] !== 'fixture' || !path) {
    return undefined;
  }
  const fixture: unknown = JSON.parse(readFileSync(path, 'utf8'));
  // A file of another shape stops the launch, as one that is no JSON does.
  Schema.asserts(GeoFixture, fixture);
  return makeFakeGeoClient(fixture).client;
};

/**
 * GeoClient over the Swift helper: every `geo.*` method is one stdio
 * request answered by MapKit. CALENDAR_GEO=off (the e2e default) makes it
 * unavailable, which the backend degrades to "no suggestions, no map".
 */
export const desktopGeoLayer: Layer.Layer<GeoClient> = Layer.succeed(
  GeoClient,
  fixtureClient() ?? geoClientFrom(helperTransport('CALENDAR_GEO')),
);
