import { useCallback, useEffect, useState } from "react";
import { api, type Category, type Device } from "./api";
import RulesTab from "./RulesTab";
import UnclassifiedTab from "./UnclassifiedTab";

type Tab = "classification" | "unclassified";

/** Các công cụ phân loại hoạt động nằm trong menu LOG. */
export default function RulesPage({ scope, tab, onChanged, notify }: { scope: Device; tab: Tab; onChanged: () => void; notify: (m: string) => void }) {
  const [cats, setCats] = useState<Category[]>([]);
  const [projects, setProjects] = useState<string[]>([]);
  const [topics, setTopics] = useState<Record<string,string>>({});

  const load = useCallback(async () => {
    const [c,p,t] = await Promise.all([api.categories(),api.taskSections(),api.projectTopics()]);
    setCats(c); setProjects(p); setTopics(t);
  }, []);
  useEffect(() => { load(); }, [load]);

  return tab === "classification"
    ? <RulesTab cats={cats} projects={projects} topics={topics} onChanged={onChanged} notify={notify} />
    : <UnclassifiedTab projects={projects} topics={topics} onChanged={onChanged} notify={notify} />;
}
