"""SQL expressions shared by catalogue, search, favourites and admin views."""

from sqlalchemy import and_, func, or_, select

from app.db.session import text_key
from app.models.collection import Collection
from app.models.item import Item
from app.models.item_image import ItemImage


def matches_text(term: str, *columns):
    """Match literal text, including SQL wildcard and escape characters."""
    key = text_key(term)
    return or_(*(func.text_key(column).contains(key, autoescape=True) for column in columns))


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


def cover_image_id():
    """A collection's picture: its spotlight item first, then the newest item.

    Drafts are left out, so a public collection never reveals an unfinished item.
    """
    return (
        select(ItemImage.id)
        .join(Item, Item.id == ItemImage.item_id)
        .where(Item.collection_id == Collection.id, Item.is_draft.is_(False))
        .order_by(
            Item.is_highlight.desc(),
            Item.created_at.desc(),
            Item.id.desc(),
            ItemImage.position,
            ItemImage.id,
        )
        .limit(1)
        .correlate(Collection)
        .scalar_subquery()
        .label("cover_image_id")
    )


def visible_collection(user_id: int):
    return or_(Collection.owner_id == user_id, Collection.is_public.is_(True))


def visible_item(user_id: int):
    return or_(
        Collection.owner_id == user_id,
        and_(Collection.is_public.is_(True), Item.is_draft.is_(False)),
    )
