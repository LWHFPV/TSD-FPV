"""Compatibility entry point for terrain route profiling."""
from forest_mission_terrain_review_v2 import review, Evidence, EXPECTED_SHA

__all__ = ["review", "Evidence", "EXPECTED_SHA"]

if __name__ == "__main__":
    from forest_mission_terrain_review_v2 import main
    main()
