import { pos } from "@/lib/tauri";
import {
  CONNECTOR_KEY,
  parseConnectorConfig,
  serializeConnectorConfig,
  type ConnectorConfig,
} from "./model";

export async function loadConnector(): Promise<ConnectorConfig | null> {
  try {
    return parseConnectorConfig(await pos.kvGet(CONNECTOR_KEY));
  } catch {
    return null;
  }
}

export async function saveConnector(config: ConnectorConfig): Promise<void> {
  await pos.kvSet(CONNECTOR_KEY, serializeConnectorConfig(config));
}

export async function clearConnector(): Promise<void> {
  await pos.kvDelete(CONNECTOR_KEY);
}
