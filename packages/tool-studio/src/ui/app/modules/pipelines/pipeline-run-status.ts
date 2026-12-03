import type { StudioPipelineRunRecord } from "../../../../types";

export type PipelineRunDisplayStatus = StudioPipelineRunRecord["status"];

export function pipelineRunDisplayStatus(props: {
  running: boolean;
  record: Pick<StudioPipelineRunRecord, "status"> | undefined;
  runError: string;
}): PipelineRunDisplayStatus {
  if (props.running) {
    return "running";
  }

  if (props.record !== undefined) {
    return props.record.status;
  }

  return props.runError.length > 0 ? "error" : "success";
}

export function pipelineRunHeading(status: PipelineRunDisplayStatus): string {
  if (status === "running") {
    return "Running";
  }

  return status === "error" ? "Run failed" : "Run succeeded";
}
