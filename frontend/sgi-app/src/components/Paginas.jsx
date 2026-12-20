import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';

const Paginas = ({ pagina, total, cambiar }) => total > 1 && (
  <nav className="np-paginas" aria-label="Páginas">
    <button type="button" className="np-mas" onClick={() => cambiar(pagina - 1)} disabled={pagina <= 1} aria-label="Anterior"><LuChevronLeft /></button>
    <span>{pagina} de {total}</span>
    <button type="button" className="np-mas" onClick={() => cambiar(pagina + 1)} disabled={pagina >= total} aria-label="Siguiente"><LuChevronRight /></button>
  </nav>
);

export default Paginas;
