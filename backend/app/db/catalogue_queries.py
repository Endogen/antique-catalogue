"""SQL expressions shared by catalogue, search, favourites and admin views."""

from sqlalchemy import func, or_, select

from app.models.item import Item
from app.models.item_image import ItemImage


def matches_text(term: str, *columns):
    """Match literal text, including SQL wildcard and escape characters."""
    return or_(*(column.icontains(term, autoescape=True) for column in columns))


def primary_image_id():
    return (
        select(ItemImage.id)
        .where(ItemImage.item_id == Item.id)
        .order_by(ItemImage.position, ItemImage.id)
        .limit(1)
        .scalar_subquery()
        .label("primary_image_id")
    )


def image_count():
    return (
        select(func.count(ItemImage.id))
        .where(ItemImage.item_id == Item.id)
        .scalar_subquery()
        .label("image_count")
    )
