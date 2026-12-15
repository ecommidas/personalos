import { useCallback, useEffect, useState } from "react";
import { api, type Category, type Device, type GoalRow } from "./api";
import CategoriesTab from "./CategoriesTab";
import RulesTab from "./RulesTab";
import UnclassifiedTab from "./UnclassifiedTab";

type Tab = "themes" | "rules" | "uncl";

/** Chủ đề & Phân loại: Chủ đề (danh mục + thời gian mục tiêu), Phân loại (quy tắc), Chưa phân loại. */
export default function RulesPage({ scope, onChanged, notify }: { scope: Device; onChanged: () => void; notify: (m: string) => void }) {
  const [tab, setTab] = useState<Tab>("themes");
  const [cats, setCats] = useState<Category[]>([]);
  const [goals, setGoals] = useState<GoalRow[]>([]);

  const load = useCallback(async () => {
    setCats(await api.categories());
    setGoals(await api.goals(scope));
  }, [scope]);
  const reload = useCallback(async () => { await load(); onChanged(); }, [load, onChanged]);
  useEffect(() => { load(); }, [load]);

  return (
    <section className="panel">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "themes"} className={tab === "themes" ? "tab on" : "tab"} onClick={() => setTab("themes")}>Chủ đề</button>
        <button role="tab" aria-selected={tab === "rules"} className={tab === "rules" ? "tab on" : "tab"} onClick={() => setTab("rules")}>Phân loại</button>
        <button role="tab" aria-selected={tab === "uncl"} className={tab === "uncl" ? "tab on" : "tab"} onClick={() => setTab("uncl")}>Chưa phân loại</button>
      </div>
      {tab === "themes" && <CategoriesTab cats={cats} goals={goals} scope={scope} reload={reload} notify={notify} />}
      {tab === "rules" && <RulesTab cats={cats} onChanged={onChanged} notify={notify} />}
      {tab === "uncl" && <UnclassifiedTab cats={cats} onChanged={onChanged} notify={notify} />}
    </section>
  );
}
