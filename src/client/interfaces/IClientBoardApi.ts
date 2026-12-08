import type {
  ClientBoardDto,
  ClientResolveBoardInputDto,
  ClientUpdateSingleSelectFieldInputDto,
} from "../../../core/entities/dto/index.ts";

export interface IClientBoardApi {
  resolveBoard(
    input: ClientResolveBoardInputDto,
  ): Promise<ClientBoardDto | null>;
  updateSingleSelectField(
    input: ClientUpdateSingleSelectFieldInputDto,
  ): Promise<void>;
}
