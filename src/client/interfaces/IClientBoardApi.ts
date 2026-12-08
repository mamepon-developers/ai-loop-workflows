import type {
  ClientAddBoardItemResultDto,
  ClientBoardDto,
  ClientResolveBoardInputDto,
  ClientUpdateSingleSelectFieldInputDto,
} from "../../../core/entities/dto/index.ts";

export interface IClientBoardApi {
  resolveBoard(
    input: ClientResolveBoardInputDto,
  ): Promise<ClientBoardDto | null>;
  findItemId(boardId: string, contentId: string): Promise<string | null>;
  addItem(
    boardId: string,
    contentId: string,
  ): Promise<ClientAddBoardItemResultDto>;
  updateSingleSelectField(
    input: ClientUpdateSingleSelectFieldInputDto,
  ): Promise<void>;
}
