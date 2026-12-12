import { useCallback, useEffect, useState } from "react";
import { api, type Category } from "./api";
import CategoriesTab from "./CategoriesTab";
import RulesTab from "./RulesTab";
import UnclassifiedTab from "./UnclassifiedTab";

type Tab = "rules" | "cats" | "uncl";

export default function RulesPage({ onChanged, notify }: { onChanged: () => void; notify: (m: string) => void }) {
  const [tab, setTab] = useState<Tab>("rules");
  const [cats, setCats] = useState<Category[]>([]);
  const reload = useCallback(async () => { setCats(await api.categories()); onChanged(); }, [onChanged]);
  useEffect(() => { api.categories().then(setCats); }, []);

  return (
    <section className="panel">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "rules"} className={tab === "rules" ? "tab on" : "tab"} onClick={() => setTab("rules")}>Quy tắc</button>
        <button role="tab" aria-selected={tab === "cats"} className={tab === "cats" ? "tab on" : "tab"} onClick={() => setTab("cats")}>Danh mục</button>
        <button role="tab" aria-selected={tab === "uncl"} className={tab === "uncl" ? "tab on" : "tab"} onClick={() => setTab("uncl")}>Chưa phân loại</button>
      </div>
      {tab === "rules" && <RulesTab cats={cats} onChanged={onChanged} notify={notify} />}
      {tab === "cats" && <CategoriesTab cats={cats} reload={reload} notify={notify} />}
      {tab === "uncl" && <UnclassifiedTab cats={cats} onChanged={onChanged} notify={notify} />}
    </section>
  );
}
