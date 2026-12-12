import React from 'react';
import { Link } from 'react-router-dom';

export function CategoryCard({ title, subtitle, image, color, to, onClick }) {
  const Tag = to ? Link : 'button';
  return (
    <Tag
      {...(to ? { to } : { type: 'button', onClick })}
      className="genre-card"
      aria-label={title}
      style={{ '--category-color': color || '#27323F' }}
    >
      <img
        className="genre-card-image"
        src={image}
        alt=""
        width="160"
        height="160"
        loading="lazy"
        decoding="async"
        onError={event => { event.currentTarget.style.visibility = 'hidden'; }}
      />
      <span className="genre-card-shade" aria-hidden="true" />
      <span className="genre-card-copy">
        <span className="genre-card-title">{title}</span>
        {subtitle && <span className="genre-card-subtitle">{subtitle}</span>}
      </span>
    </Tag>
  );
}
