import { useCallback, useEffect, useState } from "react";
import { api, type Category, type Device } from "./api";
import RulesTab from "./RulesTab";
import UnclassifiedTab from "./UnclassifiedTab";

type Tab = "classification" | "unclassified";

/** Các công cụ phân loại hoạt động nằm trong menu LOG. */
export default function RulesPage({ scope, tab, onChanged, notify }: { scope: Device; tab: Tab; onChanged: () => void; notify: (m: string) => void }) {
  const [cats, setCats] = useState<Category[]>([]);

  const load = useCallback(async () => {
    setCats(await api.categories());
  }, []);
  useEffect(() => { load(); }, [load]);

  return tab === "classification"
    ? <RulesTab cats={cats} onChanged={onChanged} notify={notify} />
    : <UnclassifiedTab cats={cats} onChanged={onChanged} notify={notify} />;
}
