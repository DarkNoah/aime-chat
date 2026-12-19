import { BaseAgent, BaseAgentParams } from './base-agent';
import os from 'os';
import { ToolType } from '@/types/tool';
import { TodoWrite } from '@/main/tools/common/todo-write';
import { AskUserQuestion } from '@/main/tools/common/ask-user-question';
import {
  TaskCreate,
  TaskGet,
  TaskList,
  TaskUpdate,
} from '@/main/tools/common/task';
import {
  Agent
} from '@/main/tools/common/agent';
import { Read } from '@/main/tools/file-system/read';
import { Write } from '@/main/tools/file-system/write';
import { Edit } from '@/main/tools/file-system/edit';
import { Glob } from '@/main/tools/file-system/glob';
import { Grep } from '@/main/tools/file-system/grep';
import { WebFetch } from '@/main/tools/web/web-fetch';
import { WebSearch } from '@/main/tools/web/web-search';
import { CodeExecution } from '@/main/tools/code/code-execution';
import {
  Bash,
  BashOutput,
  KillBash,
  ListBash,
} from '@/main/tools/file-system/bash';
import { Skill } from '@/main/tools/common/skill';
import fs from 'fs';
import path from 'path';
import { Explore } from './explore-agent';
import { codeAgentInstructions } from './prompts/code-agent-prompt';
import { Plan } from './plan-agent';
import { LibSQLDatabaseInfo, LibSQLDescribeTable, LibSQLListTable, LibSQLRun } from '@/main/tools/database/libsql';
import { Message } from '@/main/tools/common/message';
import { Exec } from '@/main/tools/exec';
import { GenerateVideo } from '@/main/tools/video/generate-video';
import { Generate3D } from '@/main/tools/3d/generate-3d';
import { GenerateImage } from '@/main/tools/image/generate-image';
import { EditImage } from '@/main/tools/image/edit-image';
import { MemoryRead, MemorySearch, MemoryList } from '@/main/tools/memory/memory';
import { CreateGoal } from '@/main/tools/common/goal';
import {
  KnowledgeBaseGetItem,
  KnowledgeBaseGraphSearch,
  KnowledgeBaseList,
  KnowledgeBaseSearch,
} from '@/main/tools/knowledge-base';
import { IntelligentUI } from '@/main/tools/common/intelligent-ui';
import { MusicGeneration, SpeechToText, TextToSpeech, ListVoices } from '@/main/tools/audio';
import { Extract } from '@/main/tools/work/extract';
import { CronsList, CronsUpdate, CronsCreate, CronsDelete } from '@/main/tools/crons';

export class CodeAgent extends BaseAgent {
  static readonly agentName = 'CodeAgent';
  id: string = 'CodeAgent';
  name: string = 'Code Agent';
  description: string = 'A code agent that can help with code related tasks.';
  instructions = codeAgentInstructions;
  // model: string = 'openai/gpt-4o-mini';
  tools: string[] = [
    // `${ToolType.BUILD_IN}:${TodoWrite.toolName}`,
    `${ToolType.BUILD_IN}:${AskUserQuestion.toolName}`,
    // `${ToolType.BUILD_IN}:${IntelligentUI.toolName}`,
    // `${ToolType.BUILD_IN}:${Task.toolName}`,
    `${ToolType.BUILD_IN}:${Bash.toolName}`,
    `${ToolType.BUILD_IN}:${BashOutput.toolName}`,
    `${ToolType.BUILD_IN}:${KillBash.toolName}`,
    `${ToolType.BUILD_IN}:${Read.toolName}`,
    `${ToolType.BUILD_IN}:${Write.toolName}`,
    `${ToolType.BUILD_IN}:${Edit.toolName}`,
    `${ToolType.BUILD_IN}:${Glob.toolName}`,
    `${ToolType.BUILD_IN}:${Grep.toolName}`,
    `${ToolType.BUILD_IN}:${WebFetch.toolName}`,
    `${ToolType.BUILD_IN}:${WebSearch.toolName}`,
    `${ToolType.BUILD_IN}:${CodeExecution.toolName}`,
    `${ToolType.BUILD_IN}:${Skill.toolName}`,
    `${ToolType.BUILD_IN}:${Agent.toolName}`,
    `${ToolType.BUILD_IN}:${Message.toolName}`,
    `${ToolType.BUILD_IN}:${TaskCreate.toolName}`,
    `${ToolType.BUILD_IN}:${TaskGet.toolName}`,
    `${ToolType.BUILD_IN}:${TaskList.toolName}`,
    `${ToolType.BUILD_IN}:${TaskUpdate.toolName}`,
    `${ToolType.BUILD_IN}:${MemorySearch.toolName}`,
    `${ToolType.BUILD_IN}:${MemoryRead.toolName}`,
    `${ToolType.BUILD_IN}:${MemoryList.toolName}`,
    // `${ToolType.BUILD_IN}:${LibSQLListTable.toolName}`,
    // `${ToolType.BUILD_IN}:${LibSQLDescribeTable.toolName}`,
    // `${ToolType.BUILD_IN}:${LibSQLDatabaseInfo.toolName}`,
    // `${ToolType.BUILD_IN}:${LibSQLRun.toolName}`,
    `${ToolType.BUILD_IN}:${KnowledgeBaseSearch.toolName}`,
    // `${ToolType.BUILD_IN}:${KnowledgeBaseGraphSearch.toolName}`,
    `${ToolType.BUILD_IN}:${KnowledgeBaseList.toolName}`,

    `${ToolType.BUILD_IN}:${KnowledgeBaseGetItem.toolName}`,
    `${ToolType.BUILD_IN}:${Exec.toolName}`,
    `${ToolType.BUILD_IN}:${GenerateImage.toolName}`,
    // `${ToolType.BUILD_IN}:${GenerateVideo.toolName}`,
    // `${ToolType.BUILD_IN}:${Generate3D.toolName}`,
    `${ToolType.BUILD_IN}:${EditImage.toolName}`,


    /** Audio Tools */
    `${ToolType.BUILD_IN}:${SpeechToText.toolName}`,
    `${ToolType.BUILD_IN}:${TextToSpeech.toolName}`,
    `${ToolType.BUILD_IN}:${ListVoices.toolName}`,

    `${ToolType.BUILD_IN}:${CreateGoal.toolName}`,
    `${ToolType.BUILD_IN}:${Extract.toolName}`,
    `${ToolType.BUILD_IN}:${IntelligentUI.toolName}`,

    `${ToolType.BUILD_IN}:${CronsList.toolName}`,
    `${ToolType.BUILD_IN}:${CronsCreate.toolName}`,
    `${ToolType.BUILD_IN}:${CronsUpdate.toolName}`,
    `${ToolType.BUILD_IN}:${CronsDelete.toolName}`,


    `${ToolType.SKILL}:local:aime-chat-docs`,
  ];
  subAgents: string[] = [`${Explore.agentName}`, `${Plan.agentName}`];
  constructor(params: BaseAgentParams) {
    super(params);
  }
}
