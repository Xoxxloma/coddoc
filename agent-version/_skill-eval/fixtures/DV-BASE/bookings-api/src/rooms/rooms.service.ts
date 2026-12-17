import { db } from '../db.js';

export interface RoomDto {
  id: string;
  name: string;
  floor: number;
  seats: number;
}

export async function listRooms(): Promise<RoomDto[]> {
  const { rows } = await db.query<RoomDto>('SELECT id, name, floor, seats FROM rooms ORDER BY floor, name');
  return rows;
}
