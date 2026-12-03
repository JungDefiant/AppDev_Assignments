"""Stream the ~1 GB games.json into a small filtered CSV.

games.json is too large for json.load() to materialize in memory on
machines with limited free RAM. This module parses the file
incrementally with ijson, keeping only the columns used by the
visualizations, and caches the result as games_filtered.csv so the
expensive pass only ever runs once.
"""

from pathlib import Path

import ijson
import pandas as pd

COLUMNS = [
    "name",
    "release_date",
    "price",
    "metacritic_score",
    "recommendations",
    "peak_ccu",
    "estimated_owners",
]

DATA_DIR = Path(__file__).parent
RAW_DATA = DATA_DIR / "games.json"
FILTERED_DATA = DATA_DIR / "games_filtered.csv"

PROGRESS_EVERY = 20_000


def prepare_data() -> pd.DataFrame:
    """Return the filtered games table, building the CSV cache if needed."""
    if FILTERED_DATA.exists():
        return pd.read_csv(FILTERED_DATA)

    rows: list[dict] = []
    with open(RAW_DATA, encoding="utf-8") as f:
        for app_id, game in ijson.kvitems(f, ""):
            rows.append(
                {"app_id": int(app_id), **{col: game.get(col) for col in COLUMNS}}
            )
            if len(rows) % PROGRESS_EVERY == 0:
                print(f"  streamed {len(rows):,} games ...")

    df = pd.DataFrame(rows)
    df.to_csv(FILTERED_DATA, index=False)
    print(f"Saved {len(df):,} games to {FILTERED_DATA}")
    return df


if __name__ == "__main__":
    prepare_data()
