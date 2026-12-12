import { useLocation, useRouter } from "@tanstack/react-router";

export function useRawLocationSearch() {
  const router = useRouter();
  return useLocation({
    select: (location) => {
      const entry = router.history.location;
      return entry.state.__TSR_key === location.state.__TSR_key ? entry.search : location.searchStr;
    },
  });
}
