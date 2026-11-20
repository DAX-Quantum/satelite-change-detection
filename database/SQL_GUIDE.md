# Guide to the Database SQL Files

This guide explains the SQL files under `database/`, how the tables relate, and
how the SQL fits into the application's data flow. The project has two database
schemas with different jobs:

- **`operational`** stores detailed satellite, sensor, region, image, and
  land-cover records in a normalized relational model.
- **`warehouse`** stores analysis-ready measurements in a star schema for
  summaries and time-series reports.

The SQL files define and demonstrate the database. The Python ETL pipeline
loads and transforms the CSV data between the two schemas.

## 1. How the data is connected

```text
OPERATIONAL (detailed source records)

satellite 1 ────────< sensor 1 ────────< observation >──────── 1 region
                                          │       │
                                          │       └───────────< image_data
                                          │
                                          └──< observation_land_cover >── 1 land_cover

region 1 ──────────< change_event >──────── 1 land_cover (from)
                              └──────────── 1 land_cover (to)

                      │
                      │ ETL copies, maps keys, and aggregates
                      ▼

WAREHOUSE (analysis model)

dim_satellite ─┐
dim_sensor ────┤
dim_region ────┼──── fact_observation
dim_date ──────┤
dim_land_cover ┘
                      │
                      └──── mvw_regional_quarterly_landcover
                            (precomputed quarterly summary)
```

`1 ────<` means one parent row can be related to many child rows. For example,
one satellite can carry several sensors. An observation belongs to one sensor
and one region, and can have multiple image files.

An observation can contain multiple land-cover classes, and a class can appear
in many observations. `observation_land_cover` resolves this many-to-many
relationship. Its `area` belongs to a particular observation/class pairing.
`change_event` is a separate record of a transition from one class to another
in a region over a date range.

The warehouse fact row represents a measurement at the grain of
**region + date + sensor + land-cover class**. It contains references to
warehouse dimension keys and an aggregated area. Dimension tables keep their
own surrogate keys; their operational IDs are retained for ETL matching and
traceability, not as foreign keys to the operational schema. The warehouse is
therefore populated from operational data by ETL, rather than linked directly
to the operational tables.

## 2. File-by-file guide

### `schema/` — operational table definitions

#### [`schema/01_tables.sql`](./schema/01_tables.sql)

Creates the `operational` schema, enables PostGIS, and creates the normalized
tables:

- `satellite` and `sensor` store platform and instrument details.
- `region` stores monitored areas as WGS84 (`SRID 4326`) polygons.
- `observation` records a sensor pass over a region, including its footprint.
- `image_data` stores files associated with an observation.
- `land_cover` stores class names such as Forest or Urban.
- `observation_land_cover` associates observations with classes and records
  measured area.
- `change_event` records an area's transition between two land-cover classes.

Primary keys identify rows; foreign keys connect related rows. The geometry
columns use PostGIS types so spatial predicates and measurements can operate on
the region boundaries and observation footprints.

#### [`schema/02_constraints.sql`](./schema/02_constraints.sql)

Adds rules that are more specific than the basic primary-key and foreign-key
relationships. Examples include valid satellite statuses, positive sensor
resolution, nonnegative area and file size, valid change-date ordering, and
requiring a change event's source and destination classes to differ.

These rules protect data regardless of whether it is inserted by ETL, the
application, or a manual SQL statement.

#### [`schema/03_indexes.sql`](./schema/03_indexes.sql)

Adds indexes for commonly joined foreign-key columns and observation dates.
It also adds GiST indexes to region boundaries and observation footprints.
GiST helps PostGIS find likely spatial matches for operations such as
`ST_Intersects`; the exact spatial predicate still determines the final result.

### `seeds/` — reference rows

#### [`seeds/01_reference_seeds.sql`](./seeds/01_reference_seeds.sql)

Adds example satellites, sensors, land-cover classes, and monitored region
polygons. It uses `ON CONFLICT` to update rows with the same IDs and resets
their generated-ID sequences to follow the inserted IDs.

These are starter/reference records. The normal ETL Stage 1 load truncates and
reloads the operational tables from CSV files, so it replaces these seed rows.
Run the seed script when you want to inspect or use the reference dataset
without running ETL.

### `warehouse/` — star schema definitions

#### [`warehouse/01_dimensions.sql`](./warehouse/01_dimensions.sql)

Creates the `warehouse` schema and dimensions for satellites, sensors, regions,
land-cover classes, and dates. The first four dimensions have their own
surrogate keys plus the corresponding operational ID used by ETL. The date
dimension is pre-populated for every day from 2021-01-01 through 2025-12-31,
with calendar attributes such as month, quarter, and year.

#### [`warehouse/02_fact.sql`](./warehouse/02_fact.sql)

Creates `fact_observation`, the central warehouse measurement table. Each fact
references one row in each applicable dimension and records area and
observation count. Its unique constraint enforces the declared grain and
prevents duplicate region/date/sensor/land-cover combinations.

#### [`warehouse/03_indexes.sql`](./warehouse/03_indexes.sql)

Indexes the fact table's dimension-key columns to support common joins and
filters in warehouse analytics.

### `analytics/` — reusable analytics objects and example queries

#### [`analytics/01_spatial_queries.sql`](./analytics/01_spatial_queries.sql)

Runs four examples against the operational schema: region/footprint overlap and
coverage percentage, full-containment checks, distances between region
centroids, and exporting region geometry as GeoJSON. Areas and distances cast
geometries to `geography` so PostGIS calculates metric measurements on the
WGS84 spheroid.

#### [`analytics/02_olap_queries.sql`](./analytics/02_olap_queries.sql)

Runs four warehouse examples: land-cover composition with `ROLLUP`,
year-over-year comparisons with `LAG`, satellite/sensor metrics, and a rolling
three-quarter urban-area average. These are queries to run for results; they do
not create tables or views.

#### [`analytics/03_views_and_procedures.sql`](./analytics/03_views_and_procedures.sql)

Creates reusable database objects:

- `operational.vw_change_event_details` joins change events to readable
  region and land-cover details and provides GeoJSON.
- `warehouse.mvw_regional_quarterly_landcover` stores precomputed quarterly
  land-cover aggregates for faster reads.
- `operational.fn_compare_landcover(...)` compares class areas for a region on
  two observation dates.
- `operational.change_event_audit`, its trigger function, and the trigger
  record each inserted or updated change event.

The materialized view is a stored snapshot: after fact data changes, refresh it
with `REFRESH MATERIALIZED VIEW warehouse.mvw_regional_quarterly_landcover;`.
The ETL orchestrator performs this refresh after loading the warehouse.

### `queries/` — demonstration and verification scripts

These files are runnable examples, not required schema-creation steps. They
assume the relevant schemas and data already exist.

#### [`queries/01_operational_crud_and_3nf.sql`](./queries/01_operational_crud_and_3nf.sql)

Demonstrates normalized joins across satellites, sensors, observations, and
regions; joins through the observation/land-cover bridge; joins image files to
their observation and sensor; and checks selected relationships for orphan
rows. Despite `CRUD` in its filename, the statements in this file are read-only
`SELECT` queries.

#### [`queries/02_postgis_spatial_analysis.sql`](./queries/02_postgis_spatial_analysis.sql)

Demonstrates spatial overlap and coverage, containment, region-centroid
distances, query-plan inspection for a bounding-box/spatial predicate, and
construction of GeoJSON features. It complements
`analytics/01_spatial_queries.sql` with additional examples and an
`EXPLAIN ANALYZE` run.

#### [`queries/03_data_warehouse_olap_rollup.sql`](./queries/03_data_warehouse_olap_rollup.sql)

Demonstrates hierarchical subtotals with `ROLLUP`, cross-tab summaries with
`CUBE`, selected combinations with `GROUPING SETS`, and a query-plan/timing
comparison between aggregating fact rows and looking up the materialized view.

#### [`queries/04_advanced_window_functions.sql`](./queries/04_advanced_window_functions.sql)

Demonstrates year-over-year comparisons with `LAG`, rolling three-quarter
averages, change-event ranking with `ROW_NUMBER` and `DENSE_RANK`, and
year-to-date accumulated area. Window functions compare or aggregate related
rows without collapsing each group into a single output row.

#### [`queries/05_stored_procedures_and_triggers.sql`](./queries/05_stored_procedures_and_triggers.sql)

Calls `fn_compare_landcover`, tests the change-event audit trigger inside a
transaction and rolls the test back, refreshes and reads the materialized view,
and demonstrates handling of a duplicate fact-grain violation.

The trigger test is deliberately rolled back so its simulated event and audit
rows do not persist. The view refresh, however, runs outside that test
transaction and persists its refreshed contents.

## 3. How data gets into the tables

The normal data flow is:

1. Apply the operational table definitions, constraints, and indexes.
2. Apply the warehouse dimensions, fact table, and fact indexes.
3. Apply the reusable views, function, materialized view, and trigger.
4. Run `python etl/run_pipeline.py`.
   - ETL Stage 1 reads and validates CSV files, then reloads operational data.
   - ETL Stage 2 matches operational IDs to dimension rows and aggregates
     `observation_land_cover` measurements into `fact_observation`.
   - The orchestrator refreshes the quarterly materialized view.
5. Run any `analytics/*.sql` or `queries/*.sql` file to explore the loaded data.

The reference seed script is optional and is not a substitute for the CSV ETL
load. The ETL Stage 1 reload truncates the operational tables; Stage 2 reloads
the warehouse. Plan to run the pipeline after creating the tables, before
expecting the analytics queries to show the CSV dataset.

## 4. Initial setup with Docker Compose

From the repository root, after configuring `.env` and starting the database
with `docker compose up -d`, run the DDL files in dependency order. The
container mounts the repository's `database/` directory at `/database`.

```bash
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 \
  -U satellite_admin -d satellite_db -f /database/schema/01_tables.sql
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 \
  -U satellite_admin -d satellite_db -f /database/schema/02_constraints.sql
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 \
  -U satellite_admin -d satellite_db -f /database/schema/03_indexes.sql
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 \
  -U satellite_admin -d satellite_db -f /database/warehouse/01_dimensions.sql
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 \
  -U satellite_admin -d satellite_db -f /database/warehouse/02_fact.sql
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 \
  -U satellite_admin -d satellite_db -f /database/warehouse/03_indexes.sql
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 \
  -U satellite_admin -d satellite_db -f /database/analytics/03_views_and_procedures.sql
python etl/run_pipeline.py
```

To load the optional reference rows instead, run
`/database/seeds/01_reference_seeds.sql` after the operational schema is
created. Remember that a subsequent ETL run replaces those operational rows.

The setup DDL scripts are intended for a fresh database and are not all
idempotent: for example, the constraints, indexes, and date rows cannot simply
be created/inserted a second time. Do not rerun the initial setup sequence on a
populated database without first planning a reset or writing a migration.

## 5. A few SQL concepts used here

- **`JOIN`** follows primary-key/foreign-key relationships to combine related
  records.
- **`GROUP BY`** combines rows into summaries; `SUM` and `AVG` calculate
  measures for each group.
- **`ROLLUP`, `CUBE`, and `GROUPING SETS`** request multiple levels or
  combinations of grouped summaries.
- **Window functions** such as `LAG`, `AVG() OVER`, and `ROW_NUMBER` calculate
  comparisons or rankings across nearby or related rows while retaining
  row-level output.
- **PostGIS** stores geometries and provides spatial operations such as
  `ST_Intersects`, `ST_Intersection`, `ST_Contains`, `ST_Area`, and
  `ST_Distance`.
- **Constraints** reject invalid or duplicate data; **indexes** help locate
  rows more efficiently; **views** save reusable query definitions; and
  **materialized views** save query results until refreshed.
- **Transactions** group changes so they can be committed or rolled back.
  Triggers run automatically in response to configured table changes.
