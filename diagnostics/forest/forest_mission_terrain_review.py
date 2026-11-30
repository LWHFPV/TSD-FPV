"""Compatibility entry point for terrain route profiling."""
from forest_mission_terrain_review_v2 import review, Evidence, EXPECTED_SHA

__all__ = ["review", "Evidence", "EXPECTED_SHA"]

if __name__ == "__main__":
    import argparse, json
    from datetime import datetime
    parser = argparse.ArgumentParser()
    parser.add_argument("archive")
    parser.add_argument("mission")
    parser.add_argument("--as-of", required=True)
    args = parser.parse_args()
    evidence = Evidence(args.archive, EXPECTED_SHA)
    timestamp = datetime.fromisoformat(args.as_of)
    with open(args.mission, encoding="utf-8") as stream:
        mission = json.load(stream)
    print(json.dumps(review(mission, evidence, timestamp, timestamp), ensure_ascii=False, indent=2))
