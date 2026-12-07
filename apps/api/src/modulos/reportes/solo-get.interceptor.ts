import {
  CallHandler,
  ExecutionContext,
  Injectable,
  MethodNotAllowedException,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Observable } from 'rxjs';

/**
 * Responde 405 a un `HEAD` en una ruta que entrega un archivo y deja una fila de auditoría (la exportación, criterio 71 de
 * 009): Express atiende un `HEAD` con la ruta del `GET`, así que sin esto armaría el libro y auditaría sin entregar nada.
 * Se escribe como el decorador **más alto** de la ruta, para que corra después de los interceptores de alcance y de módulo
 * (el orden de rechazos 401, 409, 403 no cambia) y antes de validar la consulta y de llamar al controlador.
 */
@Injectable()
export class SoloGetInterceptor implements NestInterceptor {
  intercept(contexto: ExecutionContext, siguiente: CallHandler): Observable<unknown> {
    if (contexto.getType() === 'http') {
      const metodo = contexto.switchToHttp().getRequest<Request>().method;
      if (metodo !== 'GET') throw new MethodNotAllowedException();
    }
    return siguiente.handle();
  }
}
