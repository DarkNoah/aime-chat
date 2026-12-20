import { useEffect, useState } from 'react';

export type ModelsCatalog = Record<string, any>;

export function useModelsCatalog() {
  const [modelsData, setModelsData] = useState<ModelsCatalog>({});

  useEffect(() => {
    let cancelled = false;

    window.electron.providers
      .getModelsCatalog()
      .then((data) => {
        if (!cancelled) {
          setModelsData(data || {});
        }
        return data;
      })
      .catch(() => {
        if (!cancelled) {
          setModelsData({});
        }
        return {};
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return modelsData;
}
